# =========================================================
# LIBRARY / DOCUMENTS ROUTES
# =========================================================

import os

from flask import Blueprint, request, current_app
from werkzeug.utils import secure_filename
import mysql.connector

from database.db import query_all, query_one, execute
from utils.helpers import success, error, get_json
from utils.security import token_required, admin_required
from utils.validators import to_int

library_bp = Blueprint(
    "library",
    __name__,
    url_prefix="/api/library"
)

DOCUMENT_SELECT = (
    "SELECT d.id, d.user_id, u.name AS student_name, d.document_name, "
    "d.document_type, d.file_path, d.uploaded_at "
    "FROM documents d LEFT JOIN users u ON d.user_id = u.id"
)

ALLOWED_EXTENSIONS = {
    "pdf", "doc", "docx", "ppt", "pptx", "xls", "xlsx",
    "txt", "png", "jpg", "jpeg", "zip"
}


def _uploads_dir(user_id):
    """Return (and create) the upload directory for a user."""

    base = os.path.join(current_app.root_path, "uploads", f"user_{user_id}")
    os.makedirs(base, exist_ok=True)
    return base


def _allowed(filename):
    return (
        "." in filename
        and filename.rsplit(".", 1)[1].lower() in ALLOWED_EXTENSIONS
    )


# =========================================================
# LIST MY DOCUMENTS
# =========================================================

@library_bp.route("/documents", methods=["GET"])
@token_required
def list_documents():

    user_id = to_int(request.args.get("user_id"))

    query = DOCUMENT_SELECT
    params = []

    if request.user_role == "admin":

        # Admins may see every document, or one student's with ?user_id=
        query += " WHERE 1=1"

        if user_id:
            query += " AND d.user_id = %s"
            params.append(user_id)

    else:
        query += " WHERE d.user_id = %s"
        params.append(request.user_id)

    query += " ORDER BY d.uploaded_at DESC, d.id DESC"

    try:
        rows = query_all(query, tuple(params))
        return success(rows)

    except mysql.connector.Error as exc:
        return error("Could not load documents", 500, details=str(exc))


# =========================================================
# GET ONE DOCUMENT
# =========================================================

@library_bp.route("/documents/<int:document_id>", methods=["GET"])
@token_required
def get_document(document_id):

    try:
        row = query_one(DOCUMENT_SELECT + " WHERE d.id = %s", (document_id,))

        if not row:
            return error("Document not found", 404)

        if row["user_id"] != request.user_id and request.user_role != "admin":
            return error("Not allowed to view this document", 403)

        return success(row)

    except mysql.connector.Error as exc:
        return error("Could not load document", 500, details=str(exc))


# =========================================================
# ADD A DOCUMENT (metadata + optional file upload)
# =========================================================

@library_bp.route("/documents", methods=["POST"])
@token_required
def add_document():

    # Support both JSON metadata and multipart form uploads.
    if request.content_type and "multipart/form-data" in request.content_type:
        form = request.form
        document_name = (form.get("document_name") or "").strip()
        document_type = form.get("document_type")
    else:
        data = get_json()
        form = data
        document_name = (data.get("document_name") or "").strip()
        document_type = data.get("document_type")

    if not document_name:
        return error("document_name is required", 400)

    target_user = request.user_id

    if request.user_role == "admin":
        requested_user = to_int(form.get("user_id"))

        if requested_user:
            if not query_one("SELECT id FROM users WHERE id = %s", (requested_user,)):
                return error("Student not found", 404)
            target_user = requested_user

    file_path = form.get("file_path")

    upload = request.files.get("file")

    if upload and upload.filename:
        if not _allowed(upload.filename):
            return error("This file type is not allowed", 400)

        safe_name = secure_filename(upload.filename)
        folder = _uploads_dir(target_user)
        absolute = os.path.join(folder, safe_name)
        upload.save(absolute)

        # Store a relative path so it is portable across machines.
        file_path = os.path.join(
            "uploads", f"user_{target_user}", safe_name
        )

    try:
        new_id = execute(
            "INSERT INTO documents "
            "(user_id, document_name, document_type, file_path) "
            "VALUES (%s, %s, %s, %s)",
            (target_user, document_name, document_type, file_path),
            return_id=True
        )

        row = query_one(DOCUMENT_SELECT + " WHERE d.id = %s", (new_id,))

        return success(row, message="Document added", status=201)

    except mysql.connector.Error as exc:
        return error("Could not add document", 500, details=str(exc))


# =========================================================
# UPDATE DOCUMENT (admin)
# =========================================================

@library_bp.route("/documents/<int:document_id>", methods=["PUT"])
@admin_required
def update_document(document_id):

    if not query_one("SELECT id FROM documents WHERE id = %s", (document_id,)):
        return error("Document not found", 404)

    data = get_json()

    fields = {}

    if "document_name" in data:
        name = (data.get("document_name") or "").strip()
        if not name:
            return error("document_name cannot be empty", 400)
        fields["document_name"] = name

    if "document_type" in data:
        fields["document_type"] = data.get("document_type")

    if "user_id" in data:
        new_user = to_int(data.get("user_id"))
        if not new_user:
            return error("user_id must be a number", 400)
        if not query_one("SELECT id FROM users WHERE id = %s", (new_user,)):
            return error("Student not found", 404)
        fields["user_id"] = new_user

    if not fields:
        return error("No valid fields to update", 400)

    set_clause = ", ".join(f"{key} = %s" for key in fields)

    try:
        execute(
            f"UPDATE documents SET {set_clause} WHERE id = %s",
            (*fields.values(), document_id)
        )

        row = query_one(DOCUMENT_SELECT + " WHERE d.id = %s", (document_id,))

        return success(row, message="Document updated")

    except mysql.connector.Error as exc:
        return error("Could not update document", 500, details=str(exc))


# =========================================================
# DELETE DOCUMENT
# =========================================================

@library_bp.route("/documents/<int:document_id>", methods=["DELETE"])
@token_required
def delete_document(document_id):

    existing = query_one(
        "SELECT user_id, file_path FROM documents WHERE id = %s", (document_id,)
    )

    if not existing:
        return error("Document not found", 404)

    if existing["user_id"] != request.user_id and request.user_role != "admin":
        return error("Not allowed to delete this document", 403)

    try:
        execute("DELETE FROM documents WHERE id = %s", (document_id,))

        # Best-effort removal of the stored file.
        if existing.get("file_path"):
            absolute = os.path.join(current_app.root_path, existing["file_path"])
            if os.path.isfile(absolute):
                try:
                    os.remove(absolute)
                except OSError:
                    pass

        return success(message="Document deleted")

    except mysql.connector.Error as exc:
        return error("Could not delete document", 500, details=str(exc))
