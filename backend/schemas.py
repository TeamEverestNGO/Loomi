"""Pydantic request schemas."""
from typing import Optional
from pydantic import BaseModel


class LoginRequest(BaseModel):
    username: str
    password: Optional[str] = None


class SyncRequest(BaseModel):
    username: str


class CreateKeyRequest(BaseModel):
    name: str


class UpdateKeyRequest(BaseModel):
    name: str


class ChatRequest(BaseModel):
    context: Optional[str] = ""
    question: str
    model: Optional[str] = None
    history: Optional[list[dict]] = None
    web_search: bool = False
    generate_image: bool = False
    image_layout: Optional[str] = None
    mcp_ids: Optional[list[int]] = None
    extraction_id: Optional[int] = None
    progress_id: Optional[str] = None


class SkillRequest(BaseModel):
    name: str
    base_model: str
    system_prompt: str = ""
    knowledge_base: str = ""
    web_search_default: bool = False
    mcp_connector_ids: list[int] = []
    is_shared: bool = False
    shared_with: list[str] = []


class McpConnectorRequest(BaseModel):
    name: str
    provider: str = "custom"
    transport: str = "streamable_http"
    url: str
    auth_mode: str = "none"
    headers: Optional[dict[str, str]] = None
    allowed_tools: list[str] = []
    enabled: bool = True


class McpTestRequest(BaseModel):
    connector_id: Optional[int] = None
    transport: str = "streamable_http"
    url: str = ""
    auth_mode: str = "none"
    headers: Optional[dict[str, str]] = None


class McpOAuthCompleteRequest(BaseModel):
    callback_url: str
    flow_id: Optional[str] = None


class CloudModelRequest(BaseModel):
    id: str
    label: str
    provider: str = "ollama-cloud"
    endpoint_url: str = ""
    api_key: str = ""
    enabled: bool = True


class UserCloudLimitRequest(BaseModel):
    allow_cloud: bool = True
    cloud_request_limit: int = 50
    cloud_token_limit: int = 200000
    allowed_cloud_models: str = "*"


class DotRequest(BaseModel):
    name: str
    role_title: str = ""
    avatar_emoji: str = "✨"
    color: str = "espresso"
    description: str = ""
    base_model: str = "qwen3.6:35b"
    system_prompt: str = ""
    memory_notes: str = ""
    web_search_default: bool = False
    mcp_connector_ids: list[int] = []
    require_approval: bool = True
    skill_id: Optional[int] = None


class DotMemoryRequest(BaseModel):
    note: str
    replace: bool = False


class DotSpaceRequest(BaseModel):
    title: Optional[str] = None
    content: Optional[str] = None
    dot_id: Optional[int] = None
    icon: Optional[str] = None
    clear_dot: bool = False


class DotSpaceChatRequest(BaseModel):
    message: str
    dot_id: Optional[int] = None
    web_search: Optional[bool] = None
    mcp_ids: Optional[list[int]] = None
    progress_id: Optional[str] = None


class DotApprovalRequest(BaseModel):
    message_id: int
    approved: bool
    reset_usage: bool = False
