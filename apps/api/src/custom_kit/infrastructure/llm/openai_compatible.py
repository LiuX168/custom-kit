"""HTTP adapter for OpenAI Responses and OpenAI-compatible Chat Completions."""

import json
from typing import Any
from urllib.parse import urlparse

import httpx

from custom_kit.core.exceptions import LLMProviderError
from custom_kit.domain.llm import (
    ChatMessage,
    LLMRequest,
    LLMResponse,
    LLMUsage,
    OpenAIApiMode,
    ReasoningEffort,
    ToolCall,
)

_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", "host.docker.internal"}
_REASONING_MODEL_PREFIXES = ("o1", "o3", "o4", "gpt-5", "gpt-6")
_DEEPSEEK_THINKING_PREFIXES = ("deepseek-flash", "deepseek-v4-", "deepseek-reasoner")


def _model_name(model: str) -> str:
    """Allow namespaced models such as openai/o3-mini on compatible proxies."""
    return model.strip().rsplit("/", 1)[-1].lower()


def _uses_reasoning_params(model: str) -> bool:
    """OpenAI reasoning models omit temperature and expect max_completion_tokens."""
    return _model_name(model).startswith(_REASONING_MODEL_PREFIXES)


def _is_deepseek_thinking(model: str) -> bool:
    return _model_name(model).startswith(_DEEPSEEK_THINKING_PREFIXES)


def _supports_reasoning_effort(model: str, api_mode: OpenAIApiMode = "responses") -> bool:
    return _uses_reasoning_params(model) or (
        api_mode == "chat_completions" and _is_deepseek_thinking(model)
    )


def is_local_url(base_url: str) -> bool:
    """Return True when the target endpoint resolves to a loopback/local host."""
    parsed = urlparse(base_url)
    hostname = (parsed.hostname or "").lower()
    return hostname in _LOCAL_HOSTS


def _serialize_message(message: ChatMessage, deepseek_key: object | None = None) -> dict[str, Any]:
    payload: dict[str, Any] = {"role": message.role, "content": message.content}
    if deepseek_key is not None and message.role == "assistant":
        # Persisted history and other providers have no live DeepSeek context.
        payload["reasoning_content"] = (
            message.tool_calls[0]._provider_context.get(deepseek_key, "")
            if message.tool_calls
            else ""
        )
    if message.role == "assistant" and message.tool_calls:
        payload["tool_calls"] = [
            {
                "id": call.id,
                "type": "function",
                "function": {"name": call.name, "arguments": call.arguments},
            }
            for call in message.tool_calls
        ]
        if not message.content:
            payload["content"] = None
    if message.role == "tool":
        if message.tool_call_id:
            payload["tool_call_id"] = message.tool_call_id
        if message.name:
            payload["name"] = message.name
    return payload


def _responses_input(messages: list[ChatMessage], context_key: object) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for message in messages:
        if message.role == "system":
            continue
        if message.role == "tool":
            items.append(
                {
                    "type": "function_call_output",
                    "call_id": message.tool_call_id,
                    "output": message.content,
                }
            )
            continue
        if message.role == "user" or message.content:
            items.append({"role": message.role, "content": message.content})
        if message.role == "assistant":
            for call in message.tool_calls:
                items.extend(call._provider_context.get(context_key, ()))
                items.append(
                    {
                        "type": "function_call",
                        "call_id": call.id,
                        "name": call.name,
                        "arguments": call.arguments,
                    }
                )
    return items


def _responses_tool(tool: dict[str, Any]) -> dict[str, Any]:
    function = tool.get("function")
    if tool.get("type") == "function" and isinstance(function, dict):
        return {"type": "function", **function}
    return tool


def _tool_call(call_id: object, function: dict[str, Any]) -> ToolCall:
    if not call_id:
        raise ValueError("Missing function call ID")
    arguments = function.get("arguments", "{}")
    if isinstance(arguments, dict):
        # Some compatible providers return an object instead of a JSON string.
        arguments = json.dumps(arguments, ensure_ascii=False)
    return ToolCall(id=str(call_id), name=function["name"].strip(), arguments=arguments)


def _parse_responses_output(
    data: dict[str, Any], context_key: object
) -> tuple[str, list[ToolCall]]:
    text = data.get("output_text")
    parts: list[str] = []
    calls: list[ToolCall] = []
    pending: list[dict[str, Any]] = []
    output = data.get("output", [])
    if not isinstance(output, list):
        raise ValueError("Invalid Responses output")
    for item in output:
        if item.get("type") == "reasoning" and item.get("encrypted_content"):
            pending.append(item)
        elif item.get("type") == "function_call":
            call = _tool_call(item.get("call_id") or item.get("id"), item)
            if pending:
                call._provider_context[context_key] = pending
                pending = []
            calls.append(call)
        elif item.get("type") == "message" and not text:
            parts.extend(
                part["text"]
                for part in item["content"]
                if part.get("type") in {"output_text", "text"}
            )
    return text or "".join(parts), calls


def _parse_chat_output(data: dict[str, Any], context_key: object) -> tuple[str, list[ToolCall]]:
    message = data["choices"][0]["message"]
    calls = [
        _tool_call(item.get("id") or f"call_{index + 1}", item["function"])
        for index, item in enumerate(message.get("tool_calls") or [])
    ]
    if calls and isinstance(message.get("reasoning_content"), str):
        calls[0]._provider_context[context_key] = message["reasoning_content"]
    return message.get("content") or "", calls


def _parse_usage(raw: object) -> LLMUsage:
    if raw is None:
        return LLMUsage()
    if not isinstance(raw, dict):
        raise ValueError("Invalid token usage")
    return LLMUsage(
        prompt_tokens=raw.get("input_tokens", raw.get("prompt_tokens", 0)),
        completion_tokens=raw.get("output_tokens", raw.get("completion_tokens", 0)),
        total_tokens=raw.get("total_tokens", 0),
    )


def _error_message(data: object, api_key: str) -> str:
    """Show a bounded provider diagnostic without echoing credentials or the full body."""
    if not isinstance(data, dict):
        return ""
    message = data.get("error", data)
    if isinstance(message, dict):
        message = message.get("message") or message.get("detail")
    if not isinstance(message, str):
        return ""
    if api_key:
        message = message.replace(api_key, "[redacted]")
    return " ".join(message.split())[:300]


class OpenAICompatibleProvider:
    """Keep Chat Completions as the default for local servers and compatible proxies."""

    def __init__(
        self,
        *,
        base_url: str,
        api_key: str,
        model: str,
        timeout_seconds: float = 60.0,
        provider_label: str | None = None,
        api_mode: OpenAIApiMode = "chat_completions",
        default_reasoning_effort: ReasoningEffort | None = None,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._api_key = api_key
        self._model = model
        self._timeout = timeout_seconds
        self._provider_label = provider_label
        self._api_mode = api_mode
        self._default_reasoning_effort = default_reasoning_effort
        self._context_key = object()

    @property
    def provider_name(self) -> str:
        if self._provider_label:
            return self._provider_label
        return "ollama_local" if self.is_local else "openai_compatible"

    @property
    def model_name(self) -> str:
        return self._model

    @property
    def api_mode(self) -> OpenAIApiMode:
        return self._api_mode

    @property
    def default_reasoning_effort(self) -> ReasoningEffort | None:
        return self._default_reasoning_effort

    @property
    def is_local(self) -> bool:
        return is_local_url(self._base_url)

    def _responses_body(self, request: LLMRequest) -> dict[str, Any]:
        body: dict[str, Any] = {
            "model": self._model,
            "input": _responses_input(request.messages, self._context_key),
            "store": False,  # Discovery history is managed locally.
        }
        instructions = [m.content for m in request.messages if m.role == "system"]
        if instructions:
            body["instructions"] = "\n\n".join(instructions)
        if request.tools:
            body["tools"] = [_responses_tool(tool) for tool in request.tools]
        if request.max_tokens is not None:
            body["max_output_tokens"] = request.max_tokens
        if _supports_reasoning_effort(self._model):
            effort = request.reasoning_effort or self._default_reasoning_effort
            if effort:
                body["reasoning"] = {"effort": effort}
        else:
            body["temperature"] = request.temperature
        return body

    def _chat_body(self, request: LLMRequest) -> dict[str, Any]:
        deepseek_tools = request.tools and _is_deepseek_thinking(self._model)
        deepseek_key = self._context_key if deepseek_tools else None
        body: dict[str, Any] = {
            "model": self._model,
            "messages": [_serialize_message(m, deepseek_key) for m in request.messages],
        }
        if request.tools:
            body["tools"] = request.tools
            body["tool_choice"] = "auto"
        openai_reasoning = _uses_reasoning_params(self._model)
        effort = request.reasoning_effort or self._default_reasoning_effort
        if (
            effort
            and _supports_reasoning_effort(self._model, self._api_mode)
            and (not openai_reasoning or not request.tools or effort == "none")
        ):
            body["reasoning_effort"] = effort
        if not openai_reasoning:
            body["temperature"] = request.temperature
        if request.max_tokens is not None:
            body["max_completion_tokens" if openai_reasoning else "max_tokens"] = request.max_tokens
        return body

    async def generate(self, request: LLMRequest) -> LLMResponse:
        if not self.is_local and not self._api_key:
            raise LLMProviderError("Missing API key for remote OpenAI-compatible endpoint.")

        responses = self._api_mode == "responses"
        path = "responses" if responses else "chat/completions"
        headers = {"Content-Type": "application/json"}
        if self._api_key:
            headers["Authorization"] = f"Bearer {self._api_key}"
        body = self._responses_body(request) if responses else self._chat_body(request)

        try:
            async with httpx.AsyncClient(timeout=self._timeout) as client:
                response = await client.post(f"{self._base_url}/{path}", headers=headers, json=body)
                response.raise_for_status()
                data = response.json()
        except httpx.HTTPStatusError as exc:
            try:
                detail = _error_message(exc.response.json(), self._api_key)
            except ValueError:
                detail = ""
            status = exc.response.status_code
            reason = detail or exc.response.reason_phrase
            raise LLMProviderError(f"LLM HTTP {status}: {reason}") from exc
        except httpx.HTTPError as exc:
            raise LLMProviderError(f"LLM HTTP request failed: {exc}") from exc
        except ValueError as exc:
            raise LLMProviderError(f"LLM returned invalid JSON payload: {exc}") from exc

        try:
            if data.get("error"):
                detail = _error_message(data, self._api_key)
                raise LLMProviderError(detail or "LLM provider reported an error.")
            parse_output = _parse_responses_output if responses else _parse_chat_output
            content, calls = parse_output(data, self._context_key)
            if not content and not calls:
                raise LLMProviderError("Unexpected LLM response schema: missing text or tool calls")
            return LLMResponse(
                content=content,
                model=data.get("model", self._model),
                provider=self.provider_name,
                tier=request.tier,
                usage=_parse_usage(data.get("usage")),
                tool_calls=calls,
            )
        except (AttributeError, KeyError, IndexError, TypeError, ValueError) as exc:
            raise LLMProviderError(f"Unexpected LLM response schema for {path}.") from exc
