# =========================================================
# ASSIGNMENTS ROUTES
# =========================================================

import os
from datetime import datetime

from flask import Blueprint, request, current_app, send_file
from werkzeug.utils import secure_filename
import mysql.connector

from database.db import query_all, query_one, execute
from utils.helpers import success, error, get_json
from utils.security import token_required, admin_required
from utils.validators import parse_date, to_int, one_of

assignments_bp = Blueprint(
    "assignments",
    __name__,
    url_prefix="/api/assignments"
)

STATUSES = ("Pending", "Submitted", "Graded")

ALLOWED_SUBMISSION_EXTENSIONS = {
    "pdf", "doc", "docx", "ppt", "pptx", "xls", "xlsx",
    "txt", "md", "rtf", "csv", "png", "jpg", "jpeg", "gif", "zip"
}


def _upload_root():
    return os.path.join(current_app.root_path, "uploads")


def _submission_dir(user_id, assignment_id):
    """Return (and create) the folder that holds one student's submission."""

    folder = os.path.join(
        _upload_root(),
        f"user_{user_id}",
        "assignments",
        f"assignment_{assignment_id}"
    )
    os.makedirs(folder, exist_ok=True)
    return folder


def _allowed_submission(filename):
    return (
        "." in filename
        and filename.rsplit(".", 1)[1].lower() in ALLOWED_SUBMISSION_EXTENSIONS
    )


def _stored_path(relative_path):
    """Resolve a stored upload path and refuse anything outside uploads/.

    Paths are stored with forward slashes so a database written on Windows
    still works on Linux (and the reverse).
    """

    if not relative_path:
        return None

    root = os.path.abspath(_upload_root())
    absolute = os.path.abspath(
        os.path.join(
            current_app.root_path,
            *str(relative_path).replace("\\", "/").split("/")
        )
    )

    if not absolute.startswith(root + os.sep):
        return None

    return absolute


def _remove_stored_file(relative_path):
    absolute = _stored_path(relative_path)
    if absolute and os.path.isfile(absolute):
        try:
            os.remove(absolute)
        except OSError:
            pass

ASSIGNMENT_SELECT = (
    "SELECT a.id, a.user_id, a.course_id, c.course_name, c.course_code, "
    "c.faculty_name, "
    "a.title, a.description, a.due_date, a.status, a.submission_file, "
    "a.submitted_at, a.created_at "
    "FROM assignments a LEFT JOIN courses c ON a.course_id = c.id"
)


# =========================================================
# LIST MY ASSIGNMENTS
# =========================================================

@assignments_bp.route("", methods=["GET"])
@token_required
def list_assignments():

    status = request.args.get("status")

    query = ASSIGNMENT_SELECT + " WHERE a.user_id = %s"
    params = [request.user_id]

    if status:
        query += " AND a.status = %s"
        params.append(status)

    query += " ORDER BY a.due_date IS NULL, a.due_date ASC, a.id DESC"

    try:
        rows = query_all(query, tuple(params))
        return success(rows)

    except mysql.connector.Error as exc:
        return error("Could not load assignments", 500, details=str(exc))


# =========================================================
# LIST EVERY ASSIGNMENT (admin)
# =========================================================

@assignments_bp.route("/all", methods=["GET"])
@admin_required
def list_all_assignments():

    user_id = to_int(request.args.get("user_id"))
    status = request.args.get("status")

    query = (
        "SELECT a.id, a.user_id, a.course_id, c.course_name, c.course_code, "
        "c.faculty_name, "
        "a.title, a.description, a.due_date, a.status, a.submission_file, "
        "a.submitted_at, a.created_at, "
        "u.name AS student_name, u.email AS student_email "
        "FROM assignments a "
        "LEFT JOIN courses c ON a.course_id = c.id "
        "LEFT JOIN users u ON a.user_id = u.id "
        "WHERE 1=1"
    )
    params = []

    if user_id:
        query += " AND a.user_id = %s"
        params.append(user_id)

    if status:
        query += " AND a.status = %s"
        params.append(status)

    query += " ORDER BY a.due_date IS NULL, a.due_date ASC, a.id DESC"

    try:
        rows = query_all(query, tuple(params))
        return success(rows)

    except mysql.connector.Error as exc:
        return error("Could not load assignments", 500, details=str(exc))


# =========================================================
# GET ONE ASSIGNMENT
# =========================================================

@assignments_bp.route("/<int:assignment_id>", methods=["GET"])
@token_required
def get_assignment(assignment_id):

    try:
        row = query_one(ASSIGNMENT_SELECT + " WHERE a.id = %s", (assignment_id,))

        if not row:
            return error("Assignment not found", 404)

        if row["user_id"] != request.user_id and request.user_role != "admin":
            return error("Not allowed to view this assignment", 403)

        return success(row)

    except mysql.connector.Error as exc:
        return error("Could not load assignment", 500, details=str(exc))


# =========================================================
# CREATE ASSIGNMENT
# =========================================================

@assignments_bp.route("", methods=["POST"])
@admin_required
def create_assignment():

    data = get_json()

    target_user = to_int(data.get("user_id")) or request.user_id

    if target_user != request.user_id and request.user_role != "admin":
        return error("Not allowed to create an assignment for another user", 403)

    title = (data.get("title") or "").strip()

    if not title:
        return error("A title is required", 400)

    course_id = to_int(data.get("course_id"))
    description = data.get("description")
    due_date = parse_date(data.get("due_date"))

    if data.get("due_date") and not due_date:
        return error("due_date must be YYYY-MM-DD", 400)

    status = data.get("status", "Pending")

    if not one_of(status, STATUSES):
        return error("Status must be Pending, Submitted or Graded", 400)

    try:
        new_id = execute(
            "INSERT INTO assignments "
            "(user_id, course_id, title, description, due_date, status) "
            "VALUES (%s, %s, %s, %s, %s, %s)",
            (target_user, course_id, title, description, due_date, status),
            return_id=True
        )

        row = query_one(ASSIGNMENT_SELECT + " WHERE a.id = %s", (new_id,))

        return success(row, message="Assignment created", status=201)

    except mysql.connector.Error as exc:
        return error("Could not create assignment", 500, details=str(exc))


# =========================================================
# UPDATE ASSIGNMENT
# =========================================================

@assignments_bp.route("/<int:assignment_id>", methods=["PUT"])
@admin_required
def update_assignment(assignment_id):

    existing = query_one(
        "SELECT user_id FROM assignments WHERE id = %s", (assignment_id,)
    )

    if not existing:
        return error("Assignment not found", 404)

    if existing["user_id"] != request.user_id and request.user_role != "admin":
        return error("Not allowed to update this assignment", 403)

    data = get_json()

    fields = {}

    for key in ("title", "description"):
        if key in data:
            fields[key] = data[key]

    if "course_id" in data:
        fields["course_id"] = to_int(data["course_id"])

    if "user_id" in data:
        new_user = to_int(data["user_id"])
        if not new_user:
            return error("user_id must be a number", 400)
        if not query_one("SELECT id FROM users WHERE id = %s", (new_user,)):
            return error("Student not found", 404)
        fields["user_id"] = new_user

    if "due_date" in data:
        parsed = parse_date(data["due_date"])
        if data["due_date"] and not parsed:
            return error("due_date must be YYYY-MM-DD", 400)
        fields["due_date"] = parsed

    if "status" in data:
        if not one_of(data["status"], STATUSES):
            return error("Invalid status", 400)
        fields["status"] = data["status"]

    if "submission_file" in data:
        fields["submission_file"] = data["submission_file"]

    if not fields:
        return error("No valid fields to update", 400)

    set_clause = ", ".join(f"{key} = %s" for key in fields)

    try:
        execute(
            f"UPDATE assignments SET {set_clause} WHERE id = %s",
            (*fields.values(), assignment_id)
        )

        row = query_one(ASSIGNMENT_SELECT + " WHERE a.id = %s", (assignment_id,))

        return success(row, message="Assignment updated")

    except mysql.connector.Error as exc:
        return error("Could not update assignment", 500, details=str(exc))


# =========================================================
# SUBMIT ASSIGNMENT
# =========================================================

@assignments_bp.route("/<int:assignment_id>/submit", methods=["POST"])
@token_required
def submit_assignment(assignment_id):

    existing = query_one(
        "SELECT user_id, submission_file FROM assignments WHERE id = %s",
        (assignment_id,)
    )

    if not existing:
        return error("Assignment not found", 404)

    if existing["user_id"] != request.user_id and request.user_role != "admin":
        return error("Not allowed to submit this assignment", 403)

    is_multipart = bool(
        request.content_type and "multipart/form-data" in request.content_type
    )

    if is_multipart:
        submission_file = (request.form.get("submission_file") or "").strip()
        upload = request.files.get("file")
    else:
        data = get_json()
        submission_file = data.get("submission_file")
        upload = None

    if upload and upload.filename:

        max_bytes = int(current_app.config.get(
            "ASSIGNMENT_MAX_UPLOAD_BYTES", 10 * 1024 * 1024
        ))

        too_large = error(
            "This file is too large (max {:.0f} MB)".format(
                max_bytes / (1024 * 1024)
            ),
            413
        )

        # Reject an obviously oversized body before touching the disk.
        # Allow a little room for the multipart boundary and form fields.
        if request.content_length and request.content_length > max_bytes + 65536:
            return too_large

        if not _allowed_submission(upload.filename):
            return error(
                "This file type is not allowed. Use one of: "
                + ", ".join(sorted(ALLOWED_SUBMISSION_EXTENSIONS)),
                400
            )

        safe_name = secure_filename(upload.filename)

        if not safe_name:
            return error("The uploaded file name is not valid", 400)

        folder = _submission_dir(existing["user_id"], assignment_id)
        saved_path = os.path.join(folder, safe_name)
        upload.save(saved_path)

        # The body limit is approximate, so measure the saved file too.
        if os.path.getsize(saved_path) > max_bytes:
            try:
                os.remove(saved_path)
            except OSError:
                pass
            return too_large

        submission_file = "/".join([
            "uploads",
            f"user_{existing['user_id']}",
            "assignments",
            f"assignment_{assignment_id}",
            safe_name
        ])

        # A resubmission replaces the old file: remove it so a student
        # does not leave stale copies behind on disk.
        previous = existing.get("submission_file")

        if previous and previous != submission_file:
            _remove_stored_file(previous)

    elif not submission_file:
        return error(
            "Attach a file in the 'file' field or send submission_file",
            400
        )

    try:
        execute(
            "UPDATE assignments SET status = 'Submitted', "
            "submission_file = %s, submitted_at = %s WHERE id = %s",
            (submission_file, datetime.now(), assignment_id)
        )

        row = query_one(ASSIGNMENT_SELECT + " WHERE a.id = %s", (assignment_id,))

        return success(row, message="Assignment submitted")

    except mysql.connector.Error as exc:
        return error("Could not submit assignment", 500, details=str(exc))


# =========================================================
# DOWNLOAD A SUBMITTED FILE
# =========================================================

@assignments_bp.route("/<int:assignment_id>/submission", methods=["GET"])
@token_required
def download_submission(assignment_id):

    row = query_one(
        "SELECT user_id, submission_file FROM assignments WHERE id = %s",
        (assignment_id,)
    )

    if not row:
        return error("Assignment not found", 404)

    if row["user_id"] != request.user_id and request.user_role != "admin":
        return error("Not allowed to view this submission", 403)

    absolute = _stored_path(row.get("submission_file"))

    if not absolute or not os.path.isfile(absolute):
        return error("No uploaded submission file was found", 404)

    return send_file(
        absolute,
        as_attachment=True,
        download_name=os.path.basename(absolute)
    )


# =========================================================
# DELETE ASSIGNMENT
# =========================================================

@assignments_bp.route("/<int:assignment_id>", methods=["DELETE"])
@admin_required
def delete_assignment(assignment_id):

    existing = query_one(
        "SELECT user_id, submission_file FROM assignments WHERE id = %s",
        (assignment_id,)
    )

    if not existing:
        return error("Assignment not found", 404)

    if existing["user_id"] != request.user_id and request.user_role != "admin":
        return error("Not allowed to delete this assignment", 403)

    try:
        execute("DELETE FROM assignments WHERE id = %s", (assignment_id,))
        _remove_stored_file(existing.get("submission_file"))
        return success(message="Assignment deleted")

    except mysql.connector.Error as exc:
        return error("Could not delete assignment", 500, details=str(exc))
