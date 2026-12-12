"""Deterministic, local-only detection and replacement of sensitive text."""

import re
from collections import Counter
from collections.abc import Sequence
from ipaddress import AddressValueError, IPv4Address, IPv4Network
from math import log2
from urllib.parse import urlsplit

from custom_kit.domain.privacy import (
    RedactionFinding,
    RedactionPreviewResponse,
    RedactionRuleInput,
    compile_rule_regex,
)

_PLACEHOLDER = re.compile(r"\[REDACTED_[A-Z0-9_]+\]")
_PRIVATE_KEY = re.compile(
    r"-----BEGIN ((?:[A-Z0-9]+ )*PRIVATE KEY)-----.*?-----END \1-----", re.DOTALL
)
_SECRET = re.compile(
    r"(?<![A-Za-z0-9_])(?:"
    r"(?:sk-|gh[pousr]_|github_pat_)[A-Za-z0-9_-]{16,}"
    r"|xox[baprs]-[A-Za-z0-9_-]{10,}"
    r"|AKIA[0-9A-Z]{16}(?![A-Za-z0-9])"
    r"|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)"
)
_ASSIGNMENT = re.compile(
    r"""(?ix)
    (?<![a-z0-9_-]) ["']?
    (?P<key>
        (?:[a-z0-9]+[_-])*
        (?: (?:api|access|secret|private|signing|encryption|master)[_-]?key(?:[_-]?id)?
            | (?:access|auth|refresh|api|session|bearer|secret|private|client)[_-]?token
            | secret | password | passwd )
        | token
        | authorization
    )
    ["']? [ \t]* [:=] [ \t]*
    (?P<scheme>(?:bearer|basic)[ \t]+)?
    (?P<value>"[^"\r\n]+" | '[^'\r\n]+' | (?:[^\s,;&<>"'\[\]{}]|&(?![\w.-]+=))+(?<![.)]))
    """
)
_NON_SECRET_VALUES = {"true", "false", "null", "none", "nil", "undefined"}
_EMAIL = re.compile(
    r"(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}"
)
_IPV4 = re.compile(r"(?<![\d.])(?:[0-9]{1,3}\.){3}[0-9]{1,3}(?!\d|\.\d)")
_PRIVATE_NETWORKS = (
    IPv4Network("10.0.0.0/8"),
    IPv4Network("172.16.0.0/12"),
    IPv4Network("192.168.0.0/16"),
    IPv4Network("100.64.0.0/10"),
)
_URL_OR_HOST = re.compile(
    r"""(?i)(?<![a-z0-9+.-])(?:[a-z][a-z0-9+.-]*://"""
    r"""[^\s<>"'()\[\],\u3002\uff0c\uff1b\uff01\uff1f]+(?<![.;:!?])"""
    r"""|(?<![@_])(?P<host>(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*)(?::\d+)?)"""
)
_INTERNAL_LABELS = {"internal", "corp", "local", "lan", "intranet"}
_BARE_HOST_TLDS = {
    "com",
    "net",
    "org",
    "io",
    "dev",
    "app",
    "cn",
    "co",
    "cloud",
    "example",
    "tech",
    "ai",
    "edu",
    "gov",
    "internal",
    "corp",
    "intranet",
    "lan",
}


def _is_bare_internal_host(match: re.Match[str]) -> bool:
    host = match.group("host")
    labels = host.split(".")
    tld = labels[-1]
    if not tld.islower():
        return False
    lowered = [part.lower() for part in labels]
    has_port = ":" in match[0]
    if tld == "local":
        return has_port
    if tld in {"internal", "corp", "intranet", "lan"}:
        return True
    return tld in _BARE_HOST_TLDS and bool(
        {"internal", "corp", "intranet"}.intersection(lowered[1:-1])
    )


# Only consider standalone tokens, never individual segments of a URL or file path.
_TOKEN = re.compile(
    r"""(?<![^\s"'(,;])[A-Za-z0-9_+!@#$%^&*/~-]{20,}={0,2}(?=$|[\s"'),;]|\.(?:\s|$))"""
)
_HEX_OR_UUID = re.compile(r"[a-fA-F0-9]+|[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}")
_PASCAL_IDENTIFIER = re.compile(r"(?:[A-Z][a-z]{2,}|[A-Z]{2,}|[0-9]+)+")


def _is_secret_assignment(match: re.Match[str]) -> bool:
    raw_value = match.group("value").strip().strip("\"'")
    lowered = raw_value.lower()
    if match.group("key").lower() == "authorization":
        if not match.group("scheme") and not lowered.startswith(("bearer ", "basic ")):
            return False
        lowered = lowered.removeprefix("bearer ").removeprefix("basic ").strip()
    return bool(lowered) and lowered not in _NON_SECRET_VALUES and not lowered.isdigit()


def _is_private_ip(value: str) -> bool:
    try:
        address = IPv4Address(value)
    except AddressValueError:
        return False
    return any(address in network for network in _PRIVATE_NETWORKS)


def _is_internal_url(value: str) -> bool:
    try:
        host = (urlsplit(value).hostname or "").rstrip(".")
    except ValueError:
        return False
    return bool(_INTERNAL_LABELS.intersection(host.split("."))) or _is_private_ip(host)


def _is_high_entropy(token: str) -> bool:
    if _HEX_OR_UUID.fullmatch(token) or _PASCAL_IDENTIFIER.fullmatch(token):
        return False
    # A slash suggests a path unless it occurs inside a padded Base64 token.
    if "/" in token and (token.startswith("/") or not token.endswith("=")):
        return False
    if not (re.search("[a-z]", token) and re.search("[A-Z]", token) and re.search("[0-9]", token)):
        return False
    probabilities = (count / len(token) for count in Counter(token).values())
    return -sum(p * log2(p) for p in probabilities) >= 4.3


def redact_text(
    text: str, custom_rules: Sequence[RedactionRuleInput] = ()
) -> RedactionPreviewResponse:
    """Match original spans in priority order, then emit substitutions in source order."""
    occupied = bytearray(len(text))
    edits: list[tuple[int, int, RedactionFinding]] = []

    def replace(match: re.Match[str], category: str, replacement: str) -> None:
        start, end = match.span()
        if start == end or occupied.find(1, start, end) != -1:
            return
        occupied[start:end] = b"\x01" * (end - start)
        if match[0] != replacement:
            finding = RedactionFinding(
                category=category, matched_text=match[0], replacement=replacement
            )
            edits.append((start, end, finding))

    # Reserve whole values before looking for tokens or aliases nested inside them.
    for match in _PLACEHOLDER.finditer(text):
        replace(match, "placeholder", match[0])
    for match in _PRIVATE_KEY.finditer(text):
        replace(match, "secret", "[REDACTED_SECRET]")
    # Consume whole URLs so public URL paths and query values aren't treated as bare hosts.
    bare_hosts = []
    for match in _URL_OR_HOST.finditer(text):
        if match["host"]:
            if _is_bare_internal_host(match):
                bare_hosts.append(match)
        elif _is_internal_url(match[0]):
            replace(match, "internal_url", "[REDACTED_INTERNAL_URL]")
    for match in _ASSIGNMENT.finditer(text):
        if _is_secret_assignment(match):
            replace(match, "secret", "[REDACTED_SECRET]")
    for match in _EMAIL.finditer(text):
        replace(match, "email", "[REDACTED_EMAIL]")
    for match in _SECRET.finditer(text):
        replace(match, "secret", "[REDACTED_SECRET]")
    for match in _IPV4.finditer(text):
        if _is_private_ip(match[0]):
            replace(match, "ip", "[REDACTED_IP]")
    for match in _TOKEN.finditer(text):
        if _is_high_entropy(match[0]):
            replace(match, "secret", "[REDACTED_SECRET]")
    for match in bare_hosts:
        replace(match, "internal_url", "[REDACTED_INTERNAL_URL]")

    # Longest literals first, then regexes in the supplied order.
    for rule in sorted(custom_rules, key=lambda r: 0 if r.is_regex else -len(r.pattern)):
        pattern = (
            compile_rule_regex(rule.pattern)
            if rule.is_regex
            else re.compile(re.escape(rule.pattern))
        )
        for match in pattern.finditer(text):
            replace(match, "custom", rule.replacement)

    parts: list[str] = []
    findings: list[RedactionFinding] = []
    cursor = 0
    for start, end, finding in sorted(edits):
        parts.extend((text[cursor:start], finding.replacement))
        findings.append(finding)
        cursor = end
    parts.append(text[cursor:])
    redacted = "".join(parts)
    return RedactionPreviewResponse(
        original_text=text,
        redacted_text=redacted,
        redacted_count=len(findings),
        has_changes=redacted != text,
        findings=findings,
    )
