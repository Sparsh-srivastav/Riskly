import asyncio
import re
from contextlib import asynccontextmanager
from uuid import UUID

from fastapi import Depends, FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import verify_token_payload
from app.models.user import User

from app.routes.auth import router as auth_router
from app.routes.contact import router as contact_router
from app.routes.report import router as report_router
from app.services.kafka_producer import get_kafka_producer, stop_kafka_producer
from app.services.ws_manager import manager


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup: connect producer
    try:
        await get_kafka_producer()
    except Exception as e:
        print(f"Warning: Could not connect to Kafka on startup: {e}")
    yield
    # Shutdown: clean up producer
    await stop_kafka_producer()


app = FastAPI(
    title="Riskly API",
    description="Real-time multi-signal fraud, spam, and identity risk assessment platform.",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router)
app.include_router(contact_router)
app.include_router(report_router)
from app.ui import router as ui_router
app.include_router(ui_router)


@app.get("/health", tags=["default"])
def health_check():
    return {"status": "ok"}


@app.websocket("/ws/feed")
async def websocket_feed_endpoint(
    websocket: WebSocket,
    db: Session = Depends(get_db),
):
    origin = websocket.headers.get("origin")
    if origin and not re.fullmatch(
        r"https?://(localhost|127\.0\.0\.1)(:\d+)?",
        origin,
    ):
        await websocket.close(code=4403, reason="Origin not allowed")
        return

    await websocket.accept()
    registered = False

    try:
        try:
            auth_message = await asyncio.wait_for(
                websocket.receive_json(),
                timeout=5,
            )
        except asyncio.TimeoutError:
            await websocket.close(code=4408, reason="Authentication timeout")
            return

        if (
            not isinstance(auth_message, dict)
            or auth_message.get("type") != "auth"
            or not isinstance(auth_message.get("token"), str)
            or not auth_message["token"].strip()
        ):
            await websocket.close(code=4401, reason="Authentication required")
            return

        try:
            payload = verify_token_payload(
                auth_message["token"],
                expected_type="access",
            )
            user_id = UUID(payload["sub"])
        except Exception:
            await websocket.close(code=4401, reason="Invalid or expired access token")
            return

        user = db.scalar(select(User).where(User.id == user_id))
        if user is None:
            await websocket.close(code=4401, reason="User not found")
            return

        await websocket.send_json({"type": "auth_success"})
        manager.register(websocket)
        registered = True

        while True:
            await websocket.receive_text()

    except WebSocketDisconnect:
        pass
    finally:
        if registered:
            manager.disconnect(websocket)
