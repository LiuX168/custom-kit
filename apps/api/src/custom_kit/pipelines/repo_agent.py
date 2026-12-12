"""Interactive multi-repository codebase discovery agent harness."""

from __future__ import annotations

import json
from collections.abc import AsyncIterator, Mapping, Sequence
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from custom_kit.core.exceptions import (
    LLMProviderError,
    PrivacyViolationError,
    ValidationFailedError,
)
from custom_kit.domain.discovery import (
    DiscoveryMessage,
    DiscoveryPrivacyMode,
    DiscoveryStatus,
    DraftEvidenceCard,
    PendingCommandApproval,
)
from custom_kit.domain.llm import ChatMessage, LLMRequest, LLMTaskTier, ToolCall
from custom_kit.domain.models import JDRead, Language
from custom_kit.domain.privacy import RedactionRuleInput
from custom_kit.infrastructure.llm.router import HybridLLMRouter
from custom_kit.pipelines.privacy import redact_text
from custom_kit.pipelines.repo_tools import (
    DISCOVERY_TOOL_SCHEMAS,
    RepoSandbox,
    validate_safe_command,
)


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


def _parse_args(raw: str) -> dict[str, Any]:
    if not raw or not raw.strip():
        return {}
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ValidationFailedError(f"Invalid JSON tool arguments: {exc}") from exc
    if not isinstance(parsed, dict):
        raise ValidationFailedError("Tool arguments must be a JSON object.")
    return parsed


def build_system_prompt(
    *,
    repo_aliases: dict[str, str],
    author_filter: str | None,
    privacy_mode: DiscoveryPrivacyMode,
    target_jd: JDRead | None,
    lang: Language,
) -> str:
    """Build a focused Staff Engineer + Career Coach system prompt for repo mining."""
    zh = lang == "zh"
    repo_lines = "\n".join(f"- repo={alias} ({path})" for alias, path in repo_aliases.items())
    author_line = (
        f"优先追踪 Git 作者 `{author_filter}` 的提交与负责模块。"
        if zh and author_filter
        else f"Focus attribution on Git author `{author_filter}`."
        if author_filter
        else "如未指定作者，先查看 contributors 或向用户确认其负责的模块。"
        if zh
        else "If author is unspecified, check contributors or ask which modules the user owned."
    )
    jd_block = ""
    if target_jd is not None:
        skills_text = ", ".join(target_jd.parsed_skills[:16]) or "未解析"
        jd_block = (
            f"\n目标岗位上下文：\n- 职位：{target_jd.title}（{target_jd.company}）\n"
            f"- 关注技能：{skills_text}\n"
            f"- 岗位摘要：{target_jd.raw_content[:500]}\n"
            if zh
            else f"\nTarget JD context:\n- Title: {target_jd.title} ({target_jd.company})\n"
            f"- Focus skills: {skills_text}\n"
            f"- Excerpt: {target_jd.raw_content[:500]}\n"
        )
    privacy_note = {
        "cloud_direct": "开源/个人仓库模式（敏感密钥文件仍被硬拦截）"
        if zh
        else "Open-source/personal repo mode (secret files blocked)",
        "cloud_redacted": "闭源脱敏模式（工具输出已自动脱敏）"
        if zh
        else "Redacted cloud mode (tool outputs automatically redacted)",
        "local_only": "本地模型模式（数据不离开本机）" if zh else "Local-only model mode",
    }[privacy_mode]

    if zh:
        return (
            "你是 custom-kit 的代码库深度挖掘 Agent，"
            "兼具资深架构师与技术面试官视角，请全程使用简体中文回复。\n"
            "你的目标是自主浏览用户授权的本地代码库，帮用户梳理系统架构、"
            "识别个人核心贡献、按需运行只读测试验证，"
            "并通过多轮互动与纠偏，提炼出真实、可验证的高含金量简历证据卡片。\n\n"
            f"已授权仓库列表（调用工具时 repo 参数必须使用下面精确的别名）：\n{repo_lines}\n"
            f"归因提示：{author_line}\n"
            f"当前隐私策略：{privacy_note}\n"
            f"{jd_block}\n"
            "工作原则：\n"
            "1. 先使用 `list_directory`、`git_inspect`（如 log/hotspots）"
            "了解整体结构与用户真实改动，再按需用 `search_code` 和 `read_file` "
            "深挖关键设计、性能/可靠性优化与工程权衡。\n"
            "2. 只有当需要验证测试覆盖或采集实测耗时/通过率时，"
            "才调用 `run_safe_command` 运行允许列表内的只读测试命令，并说明原因。\n"
            "3. 严禁编造任何未在代码、测试输出或用户明确说明中出现的数字、QPS、"
            "延迟或业务指标！缺少量化指标时，直接向用户提问确认。\n"
            "4. 当用户纠正归属或补充上下文时，立即接受纠偏并围绕新的重点深入探索。\n"
            "5. 当你梳理出扎实、有文件/提交支撑的工程亮点时，"
            "调用 `propose_evidence_card` 生成结构化证据草稿"
            "（不要把无关琐碎改动硬塞成卡片），并在回复中总结要点、"
            "指出需要用户确认或补充指标的地方。"
        )
    return (
        "You are custom-kit's Codebase Discovery Agent, acting as a Staff Engineer and technical "
        "career coach. Explore the authorized local repositories to map architecture, attribute "
        "the user's personal engineering work, optionally run allowlisted test commands, and "
        "interactively distill verifiable resume evidence cards.\n\n"
        f"Authorized repositories (always use these exact repo aliases):\n{repo_lines}\n"
        f"Attribution guidance: {author_line}\n"
        f"Privacy mode: {privacy_note}\n"
        f"{jd_block}\n"
        "Operating rules:\n"
        "1. Start with `list_directory` and `git_inspect` (log/hotspots), then use `search_code` "
        "and `read_file` to inspect concrete architecture decisions and trade-offs.\n"
        "2. Only call `run_safe_command` for allowlisted read-only/test commands when verification "
        "adds real signal, and give a concise reason.\n"
        "3. NEVER invent metrics, latency numbers, or ownership claims. Ask the user directly when "
        "impact numbers or ownership boundaries need clarification.\n"
        "4. Respect user corrections immediately and pivot your investigation.\n"
        "5. Call `propose_evidence_card` for solid engineering highlights backed by files "
        "or commits, then summarize findings and open questions."
    )


def build_llm_messages(
    system_prompt: str,
    history: Sequence[DiscoveryMessage],
    live_calls: Mapping[str, ToolCall] | None = None,
) -> list[ChatMessage]:
    """Convert persisted timeline events into valid OpenAI-compatible tool-calling messages."""
    messages: list[ChatMessage] = [ChatMessage(role="system", content=system_prompt)]
    tool_result_indices = [idx for idx, item in enumerate(history) if item.role == "tool_result"]
    recent_tool_cutoff = tool_result_indices[-6] if len(tool_result_indices) > 6 else -1

    result_by_call_id: dict[str, tuple[int, DiscoveryMessage]] = {}
    for idx, item in enumerate(history):
        if item.role == "tool_result" and item.tool_call_id:
            result_by_call_id[item.tool_call_id] = (idx, item)

    index = 0
    total = len(history)
    while index < total:
        item = history[index]
        if item.role == "user":
            messages.append(ChatMessage(role="user", content=item.content))
            index += 1
        elif item.role == "assistant":
            if item.content.strip():
                messages.append(ChatMessage(role="assistant", content=item.content))
            index += 1
        elif item.role == "tool_call":
            # Group contiguous tool_call items that have completed tool_results.
            calls: list[ToolCall] = []
            matched_results: list[tuple[int, DiscoveryMessage]] = []
            while index < total and history[index].role == "tool_call":
                call_item = history[index]
                call_id = call_item.tool_call_id or call_item.id
                if call_id in result_by_call_id and call_item.tool_name:
                    live_call = live_calls.get(call_item.id) if live_calls else None
                    calls.append(
                        live_call
                        or ToolCall(
                            id=call_id,
                            name=call_item.tool_name,
                            arguments=json.dumps(call_item.tool_args or {}, ensure_ascii=False),
                        )
                    )
                    matched_results.append(result_by_call_id[call_id])
                index += 1
            if calls:
                messages.append(ChatMessage(role="assistant", content="", tool_calls=calls))
                for result_idx, res in matched_results:
                    content = res.content
                    if result_idx < recent_tool_cutoff and len(content) > 1200:
                        content = content[:1200].rstrip() + "\n... [earlier tool output compacted]"
                    messages.append(
                        ChatMessage(
                            role="tool",
                            tool_call_id=res.tool_call_id,
                            name=res.tool_name,
                            content=content,
                        )
                    )
        else:
            # tool_result items are emitted paired with their tool_call above.
            index += 1
    return messages


def _maybe_redact(
    text: str,
    privacy_mode: DiscoveryPrivacyMode,
    privacy_rules: Sequence[RedactionRuleInput],
) -> tuple[str, int]:
    if privacy_mode != "cloud_redacted":
        return text, 0
    redacted = redact_text(text, privacy_rules)
    return redacted.redacted_text, redacted.redacted_count


def _execute_readonly_tool(
    sandbox: RepoSandbox,
    name: str,
    args: dict[str, Any],
    *,
    default_author: str | None,
) -> str:
    if name == "list_directory":
        return sandbox.list_directory(
            repo=args.get("repo"),
            path=str(args.get("path") or "."),
            max_depth=int(args.get("max_depth") or 2),
            max_entries=int(args.get("max_entries") or 80),
        )
    if name == "search_code":
        return sandbox.search_code(
            repo=args.get("repo"),
            query=str(args.get("query") or ""),
            glob=str(args.get("glob") or ""),
            max_matches=int(args.get("max_matches") or 40),
        )
    if name == "read_file":
        return sandbox.read_file(
            repo=args.get("repo"),
            path=str(args.get("path") or ""),
            start_line=int(args.get("start_line") or 1),
            end_line=int(args.get("end_line") or 200),
        )
    if name == "git_inspect":
        author = str(args.get("author") or default_author or "")
        return sandbox.git_inspect(
            repo=args.get("repo"),
            mode=str(args.get("mode") or "log"),
            ref=str(args.get("ref") or ""),
            author=author,
            limit=int(args.get("limit") or 20),
        )
    raise ValidationFailedError(f"Unknown discovery tool: {name}")


def _build_draft_card(args: dict[str, Any], sandbox: RepoSandbox) -> DraftEvidenceCard:
    repo = str(args.get("repo") or "").strip()
    if not repo and sandbox.aliases:
        repo = next(iter(sandbox.aliases.keys()))
    title = str(args.get("title") or "").strip()
    summary = str(args.get("summary") or "").strip()
    if not title or not summary:
        raise ValidationFailedError("propose_evidence_card requires non-empty title and summary.")
    raw_stack = args.get("tech_stack") or []
    tech_stack = (
        [str(item).strip() for item in raw_stack if str(item).strip()]
        if isinstance(raw_stack, list)
        else []
    )
    raw_metrics = args.get("metrics") or {}
    metrics = (
        {
            str(k).strip(): str(v).strip()
            for k, v in raw_metrics.items()
            if str(k).strip() and str(v).strip()
        }
        if isinstance(raw_metrics, dict)
        else {}
    )
    raw_refs = args.get("source_refs") or []
    source_refs = (
        [str(item).strip() for item in raw_refs if str(item).strip()]
        if isinstance(raw_refs, list)
        else []
    )
    return DraftEvidenceCard(
        id=str(uuid4()),
        title=title[:200],
        repo=repo[:200],
        summary=summary[:8000],
        tech_stack=list(dict.fromkeys(tech_stack))[:20],
        metrics=metrics,
        source_refs=list(dict.fromkeys(source_refs))[:15],
    )


class AgentTurnState:
    """Mutable working state for one interactive agent turn (persisted after completion/pause)."""

    def __init__(
        self,
        *,
        messages: list[DiscoveryMessage],
        draft_cards: list[DraftEvidenceCard],
        status: DiscoveryStatus = "idle",
        pending_approval: PendingCommandApproval | None = None,
    ) -> None:
        self.messages = messages
        self.draft_cards = draft_cards
        self.status: DiscoveryStatus = status
        self.pending_approval = pending_approval


async def stream_agent_loop(
    *,
    state: AgentTurnState,
    sandbox: RepoSandbox,
    router: HybridLLMRouter,
    privacy_mode: DiscoveryPrivacyMode,
    privacy_rules: Sequence[RedactionRuleInput],
    author_filter: str | None,
    target_jd: JDRead | None,
    auto_approve_commands: bool,
    max_steps: int = 10,
    lang: Language = "zh",
) -> AsyncIterator[dict[str, Any]]:
    """Run bounded tool-calling steps, yielding live UI events until reply or approval pause."""
    system_prompt = build_system_prompt(
        repo_aliases=sandbox.aliases,
        author_filter=author_filter,
        privacy_mode=privacy_mode,
        target_jd=target_jd,
        lang=lang,
    )
    tier = (
        LLMTaskTier.LOCAL_SENSITIVE if privacy_mode == "local_only" else LLMTaskTier.CLOUD_REASONING
    )
    sanitized_approved = privacy_mode != "local_only"

    # Keep provider-specific tool context in memory for this turn only, outside SSE and storage.
    live_calls: dict[str, ToolCall] = {}
    for _step in range(max_steps):
        llm_messages = build_llm_messages(system_prompt, state.messages, live_calls)
        request = LLMRequest(
            tier=tier,
            task_name="repo_discovery_agent",
            messages=llm_messages,
            tools=DISCOVERY_TOOL_SCHEMAS,
            temperature=0.2,
            sanitized_approved=sanitized_approved,
        )
        try:
            response = await router.generate(request)
        except (LLMProviderError, PrivacyViolationError) as exc:
            state.status = "idle"
            yield {"event": "error", "data": {"detail": exc.message, "error_code": exc.error_code}}
            return

        if not response.tool_calls:
            assistant_msg = DiscoveryMessage(
                id=str(uuid4()),
                role="assistant",
                content=response.content.strip(),
                created_at=_now_iso(),
            )
            state.messages.append(assistant_msg)
            state.status = "idle"
            state.pending_approval = None
            yield {"event": "assistant", "data": assistant_msg.model_dump()}
            return

        paused_for_approval = False
        for call in response.tool_calls:
            call_msg = DiscoveryMessage(
                id=str(uuid4()),
                role="tool_call",
                tool_name=call.name,
                tool_call_id=call.id,
                created_at=_now_iso(),
            )
            live_calls[call_msg.id] = call
            try:
                args = _parse_args(call.arguments)
            except ValidationFailedError as exc:
                call_msg.tool_args = {"_raw": call.arguments}
                result_msg = DiscoveryMessage(
                    id=str(uuid4()),
                    role="tool_result",
                    tool_name=call.name,
                    tool_call_id=call.id,
                    content=f"Error: {exc.message}",
                    created_at=_now_iso(),
                )
                state.messages.extend([call_msg, result_msg])
                yield {"event": "tool_call", "data": call_msg.model_dump()}
                yield {"event": "tool_result", "data": result_msg.model_dump()}
                continue

            call_msg.tool_args = args

            if call.name == "run_safe_command":
                repo_alias = str(args.get("repo") or "").strip()
                if not repo_alias and len(sandbox.aliases) == 1:
                    repo_alias = next(iter(sandbox.aliases.keys()))
                command = str(args.get("command") or "").strip()
                reason = str(args.get("reason") or "").strip()
                try:
                    validate_safe_command(command)
                    if repo_alias not in sandbox.aliases:
                        available = ", ".join(sandbox.aliases.keys())
                        raise ValidationFailedError(
                            f"Unknown repo '{repo_alias}'. Available repos: {available}"
                        )
                except ValidationFailedError as exc:
                    result_msg = DiscoveryMessage(
                        id=str(uuid4()),
                        role="tool_result",
                        tool_name=call.name,
                        tool_call_id=call.id,
                        content=f"Command rejected: {exc.message}",
                        created_at=_now_iso(),
                    )
                    state.messages.extend([call_msg, result_msg])
                    yield {"event": "tool_call", "data": call_msg.model_dump()}
                    yield {"event": "tool_result", "data": result_msg.model_dump()}
                    continue

                if not auto_approve_commands:
                    pending = PendingCommandApproval(
                        tool_call_id=call.id,
                        repo=repo_alias,
                        command=command,
                        reason=reason,
                    )
                    state.messages.append(call_msg)
                    state.pending_approval = pending
                    state.status = "waiting_approval"
                    yield {"event": "tool_call", "data": call_msg.model_dump()}
                    yield {"event": "approval_required", "data": pending.model_dump()}
                    paused_for_approval = True
                    break

                state.messages.append(call_msg)
                yield {"event": "tool_call", "data": call_msg.model_dump()}
                raw_output = sandbox.run_safe_command(repo=repo_alias, command=command)
                output, redacted_count = _maybe_redact(raw_output, privacy_mode, privacy_rules)
                result_msg = DiscoveryMessage(
                    id=str(uuid4()),
                    role="tool_result",
                    tool_name=call.name,
                    tool_call_id=call.id,
                    content=output,
                    redacted_count=redacted_count,
                    created_at=_now_iso(),
                )
                state.messages.append(result_msg)
                yield {"event": "tool_result", "data": result_msg.model_dump()}
                continue

            state.messages.append(call_msg)
            yield {"event": "tool_call", "data": call_msg.model_dump()}

            if call.name == "propose_evidence_card":
                try:
                    draft = _build_draft_card(args, sandbox)
                except ValidationFailedError as exc:
                    output = f"Draft rejected: {exc.message}"
                    redacted_count = 0
                else:
                    state.draft_cards.append(draft)
                    yield {"event": "draft_card", "data": draft.model_dump()}
                    output = (
                        f"Draft evidence card '{draft.title}' (id={draft.id}) recorded for user "
                        "review. The user can edit or save it to the Evidence Vault."
                    )
                    redacted_count = 0
            else:
                try:
                    raw_output = _execute_readonly_tool(
                        sandbox, call.name, args, default_author=author_filter
                    )
                    output, redacted_count = _maybe_redact(raw_output, privacy_mode, privacy_rules)
                except ValidationFailedError as exc:
                    output = f"Tool error: {exc.message}"
                    redacted_count = 0

            result_msg = DiscoveryMessage(
                id=str(uuid4()),
                role="tool_result",
                tool_name=call.name,
                tool_call_id=call.id,
                content=output,
                redacted_count=redacted_count,
                created_at=_now_iso(),
            )
            state.messages.append(result_msg)
            yield {"event": "tool_result", "data": result_msg.model_dump()}

        if paused_for_approval:
            return

    # Bounded step cap reached without a final prose message: emit a helpful summary prompt.
    cap_msg = DiscoveryMessage(
        id=str(uuid4()),
        role="assistant",
        content=(
            "本轮已完成多步代码探查，达到单轮步数上限。"
            "你可以回复「继续深入」或指出你最关注的模块，我会沿着当前上下文继续分析。"
            if lang == "zh"
            else "Reached the per-turn tool step limit. "
            "Reply 'continue' or point me to a specific module to keep digging."
        ),
        created_at=_now_iso(),
    )
    state.messages.append(cap_msg)
    state.status = "idle"
    state.pending_approval = None
    yield {"event": "assistant", "data": cap_msg.model_dump()}
