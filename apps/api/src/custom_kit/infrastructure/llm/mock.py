"""Deterministic mock LLM provider for zero-cost local development and CI tests."""

import json

from custom_kit.domain.interview import GeneratedInterviewBatch, InterviewCoaching
from custom_kit.domain.jd import JDParsedOutput
from custom_kit.domain.llm import LLMRequest, LLMResponse, LLMUsage
from custom_kit.domain.resume import StructuredResumePayload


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

        structured = any(
            "JSON_SCHEMA_REQUEST" in m.content
            or (m.role == "system" and "JSON Schema" in m.content)
            for m in request.messages
        )
        if structured and request.task_name == "jd_parse":
            # Leave the local extractor's findings intact without inventing job requirements.
            content = JDParsedOutput().model_dump_json()
        elif structured and request.task_name == "resume_tailor":
            content = StructuredResumePayload(target_title="", summary="").model_dump_json()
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
