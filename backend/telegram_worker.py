"""Optional Telegram Bot long-polling worker for instant mobile-to-dashboard invoice auditing."""

import asyncio
import logging
from pathlib import Path
from typing import Any, Callable, Coroutine, Optional

import httpx

logger = logging.getLogger(__name__)

SUPPORTED_DOC_MIMES = {
    "application/pdf",
    "image/jpeg",
    "image/png",
    "image/webp",
}


def _guess_mime_from_path(file_path: str) -> str:
    ext = Path(file_path).suffix.lower()
    if ext == ".pdf":
        return "application/pdf"
    if ext == ".png":
        return "image/png"
    if ext == ".webp":
        return "image/webp"
    return "image/jpeg"


def _format_telegram_reply(audit_dict: dict[str, Any], invoice_id: int) -> str:
    ext = audit_dict["extracted_invoice"]
    risk = audit_dict["risk_score"]
    flagged = audit_dict["total_flagged_amount"]
    status = audit_dict["status"]

    all_flags = list(audit_dict.get("invoice_flags", []))
    for row in audit_dict.get("line_item_results", []):
        all_flags.extend(row.get("flags", []))

    icon = "🚨" if risk > 0 else "✅"
    lines = [
        f"{icon} *InvoiceGuard Audit #{invoice_id}*",
        f"Vendor: *{ext['vendor_name']}*",
        f"Invoice: `{ext['invoice_number']}` | Total: ₹{ext['grand_total']:,.2f}",
        f"Status: *{status}* | Risk Score: *{risk}/100*",
        f"At Risk: *₹{flagged:,.2f}*",
    ]

    if all_flags:
        lines.append("\n*Top Alerts:*")
        for flag in all_flags[:3]:
            lines.append(f"• [{flag['category']}] {flag['message']}")
    else:
        lines.append("\nAll audit checks passed. Safe to release payout.")

    return "\n".join(lines)


async def run_telegram_worker(
    bot_token: str,
    process_invoice_fn: Callable[[bytes, str, str, str], Coroutine[Any, Any, dict[str, Any]]],
) -> None:
    """Poll Telegram Bot updates and route photos/PDFs through the real-time audit pipeline."""
    api_base = f"https://api.telegram.org/bot{bot_token}"
    file_base = f"https://api.telegram.org/file/bot{bot_token}"
    offset: Optional[int] = None

    logger.info("Telegram polling worker started.")

    async with httpx.AsyncClient(timeout=35.0) as client:
        while True:
            try:
                params: dict[str, Any] = {"timeout": 25, "allowed_updates": ["message"]}
                if offset is not None:
                    params["offset"] = offset

                resp = await client.get(f"{api_base}/getUpdates", params=params)
                if resp.status_code != 200:
                    await asyncio.sleep(5)
                    continue

                payload = resp.json()
                updates = payload.get("result", []) if isinstance(payload, dict) else []

                for update in updates:
                    update_id = update.get("update_id")
                    if isinstance(update_id, int):
                        offset = update_id + 1

                    message = update.get("message")
                    if not isinstance(message, dict):
                        continue

                    chat_id = message.get("chat", {}).get("id")
                    if chat_id is None:
                        continue

                    file_id: Optional[str] = None
                    mime_type = "image/jpeg"
                    filename = "telegram_invoice.jpg"

                    if isinstance(message.get("photo"), list) and message["photo"]:
                        largest_photo = message["photo"][-1]
                        file_id = largest_photo.get("file_id")
                        mime_type = "image/jpeg"
                        filename = f"telegram_photo_{update_id}.jpg"
                    elif isinstance(message.get("document"), dict):
                        doc = message["document"]
                        doc_mime = (doc.get("mime_type") or "").lower()
                        if doc_mime in SUPPORTED_DOC_MIMES:
                            file_id = doc.get("file_id")
                            mime_type = doc_mime
                            filename = doc.get("file_name") or f"telegram_doc_{update_id}"

                    if not file_id:
                        continue

                    file_info_resp = await client.get(
                        f"{api_base}/getFile", params={"file_id": file_id}
                    )
                    if file_info_resp.status_code != 200:
                        continue
                    file_path = file_info_resp.json().get("result", {}).get("file_path")
                    if not file_path:
                        continue

                    download_resp = await client.get(f"{file_base}/{file_path}")
                    if download_resp.status_code != 200:
                        continue

                    resolved_mime = (
                        mime_type
                        if mime_type in SUPPORTED_DOC_MIMES
                        else _guess_mime_from_path(file_path)
                    )

                    try:
                        ingest_result = await process_invoice_fn(
                            download_resp.content,
                            resolved_mime,
                            filename,
                            "TELEGRAM",
                        )
                        reply_text = _format_telegram_reply(
                            ingest_result["audit_result"],
                            ingest_result["invoice_id"],
                        )
                    except Exception as exc:
                        reply_text = f"⚠️ InvoiceGuard could not process this file: {exc}"

                    await client.post(
                        f"{api_base}/sendMessage",
                        json={
                            "chat_id": chat_id,
                            "text": reply_text,
                            "parse_mode": "Markdown",
                        },
                    )
            except asyncio.CancelledError:
                logger.info("Telegram polling worker stopped.")
                raise
            except Exception as exc:
                logger.warning("Telegram polling error: %s", exc)
                await asyncio.sleep(5)
