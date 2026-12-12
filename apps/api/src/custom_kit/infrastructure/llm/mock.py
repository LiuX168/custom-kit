"""Deterministic mock LLM provider for zero-cost local development and CI tests."""

import json

from custom_kit.domain.interview import GeneratedInterviewBatch, InterviewCoaching
from custom_kit.domain.jd import JDParsedOutput
from custom_kit.domain.llm import LLMRequest, LLMResponse, LLMUsage, ToolCall
from custom_kit.domain.resume import ResumeExemplarStyle, ResumeLLMProposal, ResumeReviewProposal


class MockLLMProvider:
    """Predictable in-process provider with zero external network calls."""

    def __init__(self, model: str = "mock-deterministic-v1") -> None:
        self._model = model

    @property
    def provider_name(self) -> str:
        return "mock"

    @property
    def model_name(self) -> str:
        return self._model

    @property
    def is_local(self) -> bool:
        return True

    async def generate(self, request: LLMRequest) -> LLMResponse:
        last_user_message = next(
            (m.content for m in reversed(request.messages) if m.role == "user"),
            "",
        )
        prompt_tokens = max(1, len(last_user_message) // 4)

        if request.task_name == "repo_discovery_agent" and request.tools:
            return self._mock_discovery_turn(request, prompt_tokens)

        structured = any(
            "JSON_SCHEMA_REQUEST" in m.content
            or (m.role == "system" and "JSON Schema" in m.content)
            for m in request.messages
        )
        if structured and request.task_name == "jd_parse":
            # Leave the local extractor's findings intact without inventing job requirements.
            content = JDParsedOutput().model_dump_json()
        elif structured and request.task_name == "resume_tailor":
            content = ResumeLLMProposal().model_dump_json()
        elif structured and request.task_name == "resume_review":
            content = ResumeReviewProposal().model_dump_json()
        elif structured and request.task_name == "exemplar_distill":
            content = ResumeExemplarStyle().model_dump_json()
        elif structured and request.task_name == "interview_generate":
            content = GeneratedInterviewBatch().model_dump_json()
        elif structured and request.task_name == "interview_practice":
            content = InterviewCoaching().model_dump_json()
        elif structured:
            payload = {
                "summary": "Mock structured output generated locally.",
                "skills": ["Python", "FastAPI", "Playwright", "CI/CD"],
            }
            content = json.dumps(payload, ensure_ascii=False)
        else:
            content = (
                f"[mock:{request.tier.value}:{request.task_name}] "
                f"Processed {len(last_user_message)} chars safely."
            )

        completion_tokens = max(1, len(content) // 4)
        return LLMResponse(
            content=content,
            model=self._model,
            provider=self.provider_name,
            tier=request.tier,
            usage=LLMUsage(
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
                total_tokens=prompt_tokens + completion_tokens,
            ),
        )

    def _mock_discovery_turn(self, request: LLMRequest, prompt_tokens: int) -> LLMResponse:
        """Deterministic multi-step tool calling for local discovery agent tests and demos."""
        last_user_idx = max(
            (i for i, msg in enumerate(request.messages) if msg.role == "user"),
            default=0,
        )
        turn_tool_msgs = [m for m in request.messages[last_user_idx + 1 :] if m.role == "tool"]
        called_names = {m.name for m in turn_tool_msgs if m.name}
        system_text = next((m.content for m in request.messages if m.role == "system"), "")
        zh = "简体中文" in system_text
        repo_alias = ""
        for line in system_text.splitlines():
            if line.startswith("- repo="):
                repo_alias = line.split("repo=", 1)[1].split()[0].strip()
                break

        tool_calls: list[ToolCall] = []
        content = ""
        if not called_names and repo_alias:
            tool_calls = [
                ToolCall(
                    id="mock_call_1",
                    name="list_directory",
                    arguments=json.dumps({"repo": repo_alias, "path": ".", "max_depth": 2}),
                ),
                ToolCall(
                    id="mock_call_2",
                    name="git_inspect",
                    arguments=json.dumps({"repo": repo_alias, "mode": "log", "limit": 8}),
                ),
            ]
        elif "propose_evidence_card" not in called_names and repo_alias:
            summary = (
                f"已完成对本地仓库 {repo_alias} 的目录结构与提交历史初探（Mock 演示模式）。"
                "接入真实 DeepSeek 或 OpenAI API Key 后可进行多轮深度架构分析与亮点挖掘。"
                if zh
                else f"Explored directory layout and Git history of {repo_alias} (Mock demo mode)."
            )
            tool_calls = [
                ToolCall(
                    id="mock_call_3",
                    name="propose_evidence_card",
                    arguments=json.dumps(
                        {
                            "title": f"{repo_alias} 核心工程实践"
                            if zh
                            else f"{repo_alias} Engineering Practice",
                            "repo": repo_alias,
                            "summary": summary,
                            "tech_stack": ["Python", "Git"],
                            "metrics": {},
                            "source_refs": [repo_alias],
                        },
                        ensure_ascii=False,
                    ),
                )
            ]
        else:
            repo_label = repo_alias or "local"
            content = (
                f"已完成对仓库 `{repo_label}` 的目录和提交历史探查，"
                "并在右侧生成了 1 张证据草稿。\n\n"
                "你可以继续告诉我：\n"
                "1. 你最核心负责的子模块或关键难题是什么？\n"
                "2. 有没有实测指标（如延迟、吞吐、测试耗时或稳定性收益）需要补充？\n"
                "（提示：当前为 Mock 演示模式，填入 DeepSeek 或 OpenAI Key 后"
                "即可开启深度代码阅读与架构剖析。）"
                if zh
                else f"Finished initial inspection of `{repo_label}` and proposed 1 draft card.\n\n"
                "Reply with the modules you owned or measured metrics to refine it further."
            )

        completion_tokens = max(1, (len(content) + sum(len(c.arguments) for c in tool_calls)) // 4)
        return LLMResponse(
            content=content,
            model=self._model,
            provider=self.provider_name,
            tier=request.tier,
            usage=LLMUsage(
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
                total_tokens=prompt_tokens + completion_tokens,
            ),
            tool_calls=tool_calls,
        )
