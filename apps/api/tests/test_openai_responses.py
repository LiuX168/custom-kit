"""Exercise the actual provider HTTP boundary without credentials or network access."""

import json
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from custom_kit.core.config import Settings
from custom_kit.core.exceptions import LLMProviderError
from custom_kit.domain.llm import (
    ChatMessage,
    LLMRequest,
    LLMTaskTier,
    LLMUsage,
    OpenAIApiMode,
    ReasoningEffort,
    ToolCall,
)
from custom_kit.infrastructure.llm.openai_compatible import OpenAICompatibleProvider
from custom_kit.infrastructure.llm.router import HybridLLMRouter

FUNCTION = {
    "name": "list_files",
    "description": "List repository files.",
    "parameters": {"type": "object", "properties": {"path": {"type": "string"}}},
}
CHAT_TOOL = {"type": "function", "function": FUNCTION}


def _mock_http(monkeypatch: pytest.MonkeyPatch, *replies: httpx.Response) -> list[httpx.Request]:
    requests: list[httpx.Request] = []
    responses = iter(replies)
    create_client = httpx.AsyncClient

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return next(responses)

    def isolated_client(**kwargs: Any) -> httpx.AsyncClient:
        return create_client(transport=httpx.MockTransport(handler), **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", isolated_client)
    return requests


def _request(**kwargs: Any) -> LLMRequest:
    return LLMRequest(
        tier=LLMTaskTier.CLOUD_REASONING,
        task_name="test",
        messages=[ChatMessage(role="user", content="Hello")],
        sanitized_approved=True,
        **kwargs,
    )


async def test_responses_tool_round_trip_and_usage(monkeypatch: pytest.MonkeyPatch) -> None:
    requests = _mock_http(
        monkeypatch,
        httpx.Response(
            200,
            json={
                "model": "gpt-5.4-mini-snapshot",
                "output": [
                    {"type": "reasoning", "summary": []},
                    {
                        "type": "message",
                        "content": [
                            {"type": "output_text", "text": "Checking "},
                            {"type": "text", "text": "files."},
                        ],
                    },
                    {
                        "type": "function_call",
                        "id": "fc_1",
                        "call_id": "call_1",
                        "name": "list_files",
                        "arguments": '{"path":"src"}',
                    },
                    {"type": "function_call", "id": "call_2", "name": "status", "arguments": {}},
                ],
                "usage": {"input_tokens": 20, "output_tokens": 10, "total_tokens": 30},
            },
        ),
        httpx.Response(
            200,
            json={
                "output_text": "Done.",
                "output": [{"type": "message", "content": [{"type": "text", "text": "Unused"}]}],
                "usage": {"prompt_tokens": 35, "completion_tokens": 2, "total_tokens": 37},
            },
        ),
    )
    provider = OpenAICompatibleProvider(
        base_url="https://api.openai.com/v1/",
        api_key="test-key",
        model="gpt-5.4-mini",
        api_mode="responses",
        default_reasoning_effort="medium",
    )
    flat_tool = {"type": "function", "name": "status", "parameters": {"type": "object"}}
    request = _request(tools=[CHAT_TOOL, flat_tool], reasoning_effort="high", max_tokens=900)
    request.messages[:0] = [
        ChatMessage(role="system", content="First instruction"),
        ChatMessage(role="system", content="Second instruction"),
    ]
    first = await provider.generate(request)
    assert first.model == "gpt-5.4-mini-snapshot"
    assert first.content == "Checking files."
    assert first.usage == LLMUsage(prompt_tokens=20, completion_tokens=10, total_tokens=30)
    assert first.tool_calls == [
        ToolCall(id="call_1", name="list_files", arguments='{"path":"src"}'),
        ToolCall(id="call_2", name="status", arguments="{}"),
    ]
    request.messages.extend(
        [
            ChatMessage(role="assistant", content=first.content, tool_calls=first.tool_calls),
            ChatMessage(role="tool", tool_call_id="call_1", content="api.py"),
            ChatMessage(role="tool", tool_call_id="call_2", content="clean"),
        ]
    )
    second = await provider.generate(request)
    assert second.content == "Done."
    assert second.usage == LLMUsage(prompt_tokens=35, completion_tokens=2, total_tokens=37)
    assert second.tool_calls == []
    assert len(requests) == 2
    assert requests[1].method == "POST"
    assert str(requests[1].url) == "https://api.openai.com/v1/responses"
    assert requests[1].headers["Authorization"] == "Bearer test-key"
    body = json.loads(requests[1].content)
    assert body["model"] == "gpt-5.4-mini"
    assert body["store"] is False
    assert body["instructions"] == "First instruction\n\nSecond instruction"
    assert body["input"] == [
        {"role": "user", "content": "Hello"},
        {"role": "assistant", "content": "Checking files."},
        {
            "type": "function_call",
            "call_id": "call_1",
            "name": "list_files",
            "arguments": '{"path":"src"}',
        },
        {"type": "function_call", "call_id": "call_2", "name": "status", "arguments": "{}"},
        {"type": "function_call_output", "call_id": "call_1", "output": "api.py"},
        {"type": "function_call_output", "call_id": "call_2", "output": "clean"},
    ]
    assert body["tools"] == [{"type": "function", **FUNCTION}, flat_tool]
    assert body["reasoning"] == {"effort": "high"}
    assert body["max_output_tokens"] == 900
    assert {"temperature", "max_tokens", "max_completion_tokens", "messages"}.isdisjoint(body)


@pytest.mark.parametrize("model", ["gpt-4.1", "gpt-4o-mini"])
async def test_responses_non_reasoning_model(monkeypatch: pytest.MonkeyPatch, model: str) -> None:
    requests = _mock_http(monkeypatch, httpx.Response(200, json={"output_text": "ok"}))
    settings = Settings(_env_file=None, cloud_llm_provider="openai", openai_api_key="test")
    router = HybridLLMRouter.from_settings(settings, cloud_model=model, reasoning_effort="high")
    response = await router.generate(_request(temperature=0.7, max_tokens=25))
    assert response.provider == "openai" and response.model == model
    assert response.content == "ok" and response.usage == LLMUsage()
    body = json.loads(requests[0].content)
    assert body["temperature"] == 0.7 and body["max_output_tokens"] == 25
    assert {"instructions", "reasoning", "reasoning_effort", "tools"}.isdisjoint(body)


@pytest.mark.parametrize("model", ["o1", "openai/o3-mini", "o4-mini", "gpt-5.4-pro"])
async def test_unset_effort_does_not_restore_temperature(
    monkeypatch: pytest.MonkeyPatch, model: str
) -> None:
    requests = _mock_http(monkeypatch, httpx.Response(200, json={"output_text": "ok"}))
    provider = OpenAICompatibleProvider(
        base_url="https://proxy.example/v1", api_key="test", model=model, api_mode="responses"
    )
    await provider.generate(_request())
    body = json.loads(requests[0].content)
    assert {"temperature", "reasoning", "max_output_tokens"}.isdisjoint(body)


@pytest.mark.parametrize(
    ("effort", "with_tools", "expected"),
    [
        (None, False, "medium"),
        ("xhigh", False, "xhigh"),
        ("high", True, None),
        ("none", True, "none"),
    ],
)
async def test_openai_chat_reasoning_and_tools(
    monkeypatch: pytest.MonkeyPatch,
    effort: ReasoningEffort | None,
    with_tools: bool,
    expected: str | None,
) -> None:
    requests = _mock_http(
        monkeypatch, httpx.Response(200, json={"choices": [{"message": {"content": "ok"}}]})
    )
    settings = Settings(
        _env_file=None,
        openai_api_key="test",
        openai_base_url="https://proxy.example/v1",
        openai_api_mode="chat_completions",
    )
    router = HybridLLMRouter.from_settings(
        settings, cloud_provider="openai", cloud_model=" openai/gpt-5.4 "
    )
    result = await router.generate(
        _request(reasoning_effort=effort, max_tokens=120, tools=[CHAT_TOOL] if with_tools else None)
    )
    assert result.content == "ok" and result.model == "openai/gpt-5.4"
    assert str(requests[0].url) == "https://proxy.example/v1/chat/completions"
    body = json.loads(requests[0].content)
    assert body["model"] == "openai/gpt-5.4"
    assert body["messages"] == [{"role": "user", "content": "Hello"}]
    assert body["max_completion_tokens"] == 120
    assert {"reasoning", "temperature", "max_tokens", "max_output_tokens"}.isdisjoint(body)
    if expected is None:
        assert "reasoning_effort" not in body
    else:
        assert body["reasoning_effort"] == expected
    if with_tools:
        assert body["tools"] == [CHAT_TOOL] and body["tool_choice"] == "auto"


@pytest.mark.parametrize(
    ("model", "effort", "expected"),
    [
        ("deepseek-flash", None, None),
        ("deepseek-flash", "medium", "medium"),
        ("deepseek-v4-pro", "high", "high"),
        ("deepseek-reasoner", "low", "low"),
        ("deepseek-chat", "high", None),
    ],
)
async def test_deepseek_chat_uses_native_token_limit_and_nested_tools(
    monkeypatch: pytest.MonkeyPatch,
    model: str,
    effort: ReasoningEffort | None,
    expected: str | None,
) -> None:
    call = {
        "id": "call_1",
        "type": "function",
        "function": {"name": "list_files", "arguments": "{}"},
    }
    message = {"content": None, "tool_calls": [call]}
    requests = _mock_http(
        monkeypatch, httpx.Response(200, json={"choices": [{"message": message}]})
    )
    settings = Settings(
        _env_file=None,
        deepseek_api_key="test",
        deepseek_model=model,
        deepseek_reasoning_effort=effort,
    )
    router = HybridLLMRouter.from_settings(settings, cloud_provider="deepseek")
    result = await router.generate(_request(max_tokens=100, tools=[CHAT_TOOL]))
    assert result.tool_calls == [ToolCall(id="call_1", name="list_files")]
    assert result.provider == "deepseek" and result.content == ""
    assert str(requests[0].url) == "https://api.deepseek.com/v1/chat/completions"
    body = json.loads(requests[0].content)
    assert body["max_tokens"] == 100 and "max_completion_tokens" not in body
    assert body.get("reasoning_effort") == expected
    assert body["tools"] == [CHAT_TOOL]


async def test_local_ollama_keeps_chat_format(monkeypatch: pytest.MonkeyPatch) -> None:
    requests = _mock_http(
        monkeypatch, httpx.Response(200, json={"choices": [{"message": {"content": "ok"}}]})
    )
    provider = OpenAICompatibleProvider(
        base_url="http://localhost:11434/v1", api_key="", model="qwen2.5-coder:7b"
    )
    request = _request(max_tokens=30, reasoning_effort="low")
    request.messages.extend(
        [
            ChatMessage(role="assistant", tool_calls=[ToolCall(id="c", name="list_files")]),
            ChatMessage(role="tool", tool_call_id="c", name="list_files", content="readme.md"),
        ]
    )
    assert (await provider.generate(request)).provider == "ollama_local"
    assert "Authorization" not in requests[0].headers
    body = json.loads(requests[0].content)
    assert body["messages"][1]["content"] is None
    assert body["messages"][1]["tool_calls"][0]["id"] == body["messages"][2]["tool_call_id"] == "c"
    assert body["max_tokens"] == 30 and body["temperature"] == request.temperature
    assert "reasoning_effort" not in body


@pytest.mark.parametrize("mode", ["responses", "chat_completions"])
async def test_http_errors_include_only_safe_diagnostics(
    monkeypatch: pytest.MonkeyPatch, mode: OpenAIApiMode
) -> None:
    provider = OpenAICompatibleProvider(
        base_url="https://api.openai.com/v1",
        api_key="secret-test-key",
        model="gpt-5.4",
        api_mode=mode,
    )
    _mock_http(
        monkeypatch,
        httpx.Response(
            400,
            json={
                "error": {"message": "Unsupported reasoning effort for model. secret-test-key"},
                "debug": "private request",
            },
        ),
        httpx.Response(502, text="private proxy error"),
        httpx.Response(200, text="invalid JSON"),
    )
    with pytest.raises(LLMProviderError, match=r"400.*Unsupported reasoning effort") as error:
        await provider.generate(_request())
    assert "secret-test-key" not in str(error.value) and "private request" not in str(error.value)
    with pytest.raises(LLMProviderError, match="502") as error:
        await provider.generate(_request())
    assert "private proxy error" not in str(error.value)
    with pytest.raises(LLMProviderError, match="invalid JSON"):
        await provider.generate(_request())


@pytest.mark.parametrize(
    "data",
    [
        None,
        [],
        {"output": []},
        {"output": [{"type": "reasoning"}]},
        {"output": [{"type": "message", "content": [None]}]},
        {"output": [{"type": "function_call", "name": "list_files"}]},
        {"output": [{"type": "function_call", "call_id": "c"}]},
        {"output_text": "ok", "usage": {"input_tokens": "bad"}},
        {"output_text": "ok", "usage": "invalid"},
        {"output_text": "ok", "usage": []},
    ],
)
async def test_malformed_responses_raise_provider_error(
    monkeypatch: pytest.MonkeyPatch, data: object
) -> None:
    _mock_http(monkeypatch, httpx.Response(200, content=json.dumps(data)))
    provider = OpenAICompatibleProvider(
        base_url="https://api.openai.com/v1", api_key="test", model="o3", api_mode="responses"
    )
    with pytest.raises(LLMProviderError, match="Unexpected LLM response schema"):
        await provider.generate(_request())


def test_structured_workflows_forward_model_and_effort_and_audit_usage(
    client: TestClient, test_settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    test_settings.openai_api_key = "test"
    test_settings.openai_api_mode = "responses"
    reply = {
        "output_text": "{}",
        "usage": {"input_tokens": 4, "output_tokens": 2, "total_tokens": 6},
    }
    requests = _mock_http(monkeypatch, *(httpx.Response(200, json=reply) for _ in range(6)))
    options = {
        "use_llm": True,
        "llm_provider": "openai",
        "llm_model": " gpt-5.4-nano ",
        "reasoning_effort": "low",
    }
    jd = client.post("/api/v1/jds", json={"title": "Developer", "raw_content": "Use Python."})
    jd_id = jd.json()["id"]
    assert client.post(f"/api/v1/jds/{jd_id}/parse", json=options).status_code == 200
    batch = client.post("/api/v1/jds/batch-parse", json={**options, "jd_ids": [jd_id]})
    assert batch.json()["processed_count"] == 1
    exemplar = client.post(
        "/api/v1/resumes/exemplars", json={**options, "title": "Style", "raw_text": "Built APIs."}
    )
    assert exemplar.status_code == 201

    evidence = client.post(
        "/api/v1/evidence",
        json={"title": "API", "source_ref": "notes.md", "raw_content": "Built Python APIs."},
    ).json()["evidence"]
    approval = client.patch(
        f"/api/v1/evidence/{evidence['id']}/approval", json={"privacy_status": "approved_sanitized"}
    )
    assert approval.status_code == 200
    resume = client.post(
        "/api/v1/resumes/generate", json={**options, "name": "Draft", "target_jd_id": jd_id}
    )
    assert resume.status_code == 201
    questions = client.post(
        "/api/v1/interviews/generate", json={**options, "resume_version_id": resume.json()["id"]}
    )
    assert questions.status_code == 201
    practice = client.post(
        f"/api/v1/interviews/{questions.json()[0]['id']}/practice",
        json={**options, "answer": "I tested the API."},
    )
    assert practice.status_code == 200

    assert len(requests) == 6
    for request in requests:
        assert request.url.path == "/v1/responses"
        body = json.loads(request.content)
        assert body["reasoning"] == {"effort": "low"} and body["model"] == "gpt-5.4-nano"
        assert "JSON Schema" in body["instructions"]
    audit = client.get("/api/v1/system/audit-logs").json()
    assert sorted(row["task_name"] for row in audit) == [
        "exemplar_distill",
        "interview_generate",
        "interview_practice",
        "jd_parse",
        "jd_parse",
        "resume_tailor",
    ]
    assert all(row["model"] == "gpt-5.4-nano" and row["total_tokens"] == 6 for row in audit)


def test_discovery_turn_and_approval_overrides_are_temporary(
    client: TestClient, test_settings: Settings, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    test_settings.openai_api_key = "test"
    test_settings.openai_api_mode = "responses"
    test_settings.deepseek_api_key = "test"
    test_settings.deepseek_model = "deepseek-flash"
    test_settings.deepseek_reasoning_effort = "low"
    call = {
        "type": "function_call",
        "call_id": "c1",
        "name": "run_safe_command",
        "arguments": json.dumps({"command": "git status --short"}),
    }
    requests = _mock_http(
        monkeypatch,
        httpx.Response(200, json={"output": [call]}),
        httpx.Response(200, json={"output_text": "OK"}),
        httpx.Response(200, json={"output_text": "Session defaults"}),
        httpx.Response(200, json={"choices": [{"message": {"content": "Switch"}}]}),
    )
    sessions = "/api/v1/discovery/sessions"
    saved = {"llm_provider": "openai", "llm_model": "gpt-5.4", "reasoning_effort": "xhigh"}
    session = client.post(sessions, json={**saved, "repo_paths": [str(tmp_path)]}).json()
    url = f"{sessions}/{session['id']}"
    paused = client.post(
        f"{url}/messages",
        json={"message": "Inspect", "llm_model": "gpt-5.4-pro", "reasoning_effort": "high"},
    )
    assert paused.json()["status"] == "waiting_approval"
    resumed = client.post(
        f"{url}/approve-command",
        json={"approved": False, "llm_model": "gpt-5.4-mini", "reasoning_effort": "none"},
    )
    assert resumed.json()["status"] == "idle"
    assert client.post(f"{url}/messages", json={"message": "Continue"}).status_code == 200
    switched = client.post(
        f"{url}/messages", json={"message": "Switch once", "llm_provider": "deepseek"}
    )
    assert all(switched.json()[key] == value for key, value in saved.items())
    first, second, third, fourth = (json.loads(request.content) for request in requests)
    assert first["model"] == "gpt-5.4-pro" and first["reasoning"] == {"effort": "high"}
    assert second["model"] == "gpt-5.4-mini" and second["reasoning"] == {"effort": "none"}
    assert [item.get("type") for item in second["input"]] == [
        None,
        "function_call",
        "function_call_output",
    ]
    assert second["input"][1]["call_id"] == second["input"][2]["call_id"] == "c1"
    assert third["model"] == "gpt-5.4" and third["reasoning"] == {"effort": "xhigh"}
    assert fourth["model"] == "deepseek-flash" and fourth["reasoning_effort"] == "low"
    changed = client.patch(url, json={"llm_provider": "deepseek"}).json()
    assert changed["llm_model"] is None and changed["reasoning_effort"] is None


@pytest.mark.parametrize("provider", ["openai", "deepseek"])
def test_discovery_replays_tool_context_only_within_the_current_turn(
    client: TestClient,
    test_settings: Settings,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    provider: str,
) -> None:
    test_settings.openai_api_key = test_settings.deepseek_api_key = "test"
    test_settings.openai_api_mode = "responses"
    test_settings.openai_model = "gpt-5.4-mini"
    test_settings.deepseek_model = "deepseek-flash"
    marker = "opaque-provider-context"
    function = {"name": "list_directory", "arguments": json.dumps({"repo": tmp_path.name})}
    reply: dict[str, object]
    if provider == "openai":
        first_reply = {
            "output": [
                {"type": "reasoning", "encrypted_content": marker, "summary": []},
                {"type": "function_call", "call_id": "call1", **function},
            ]
        }
        reply = {"output_text": "Done"}
    else:
        message = {
            "content": None,
            "reasoning_content": marker,
            "tool_calls": [{"type": "function", "id": "call1", "function": function}],
        }
        first_reply = {"choices": [{"message": message}]}
        reply = {"choices": [{"message": {"content": "Done"}}]}
    requests = _mock_http(
        monkeypatch,
        httpx.Response(200, json=first_reply),
        httpx.Response(200, json=reply),
        httpx.Response(200, json=reply),
    )
    sessions = "/api/v1/discovery/sessions"
    created = client.post(sessions, json={"repo_paths": [str(tmp_path)], "llm_provider": provider})
    url = f"{sessions}/{created.json()['id']}"
    stream = client.post(f"{url}/messages/stream", json={"message": "List files"}).text
    assert "event: tool_result" in stream and "event: done" in stream and marker not in stream
    second = json.loads(requests[1].content)
    if provider == "openai":
        assert second["input"][1]["encrypted_content"] == marker
        assert second["input"][2]["call_id"] == second["input"][3]["call_id"] == "call1"
    else:
        assert second["messages"][-2]["reasoning_content"] == marker
        assert second["messages"][-1]["tool_call_id"] == "call1"
    assert marker not in client.get(url).text
    assert marker not in client.get("/api/v1/system/audit-logs").text
    assert client.post(f"{url}/messages", json={"message": "Next turn"}).status_code == 200
    assert marker not in requests[2].content.decode()
