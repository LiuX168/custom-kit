"""Domain and application exception hierarchy."""


class CustomKitError(Exception):
    """Base application error."""

    status_code: int = 500
    error_code: str = "INTERNAL_ERROR"

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class ResourceNotFoundError(CustomKitError):
    """Raised when an entity cannot be located."""

    status_code = 404
    error_code = "RESOURCE_NOT_FOUND"


class ResourceConflictError(CustomKitError):
    """Raised when a write conflicts with an existing resource."""

    status_code = 409
    error_code = "RESOURCE_CONFLICT"


class ValidationFailedError(CustomKitError):
    """Raised when input fails application-level validation."""

    status_code = 422
    error_code = "VALIDATION_ERROR"


class PrivacyViolationError(CustomKitError):
    """Raised when a payload violates the local privacy firewall policy."""

    status_code = 403
    error_code = "PRIVACY_POLICY_VIOLATION"


class LLMProviderError(CustomKitError):
    """Raised when an LLM provider request fails or returns invalid structured output."""

    status_code = 502
    error_code = "LLM_PROVIDER_ERROR"


class PDFRenderError(CustomKitError):
    """Raised when a local browser cannot print a resume."""

    status_code = 503
    error_code = "PDF_RENDER_UNAVAILABLE"
