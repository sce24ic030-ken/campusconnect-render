# =========================================================
# SMOKE TESTS
# These run against the configured MySQL database (see .env).
#   python -m pytest tests -q
# =========================================================

import io
import time

import pytest

from app import create_app
from database.db import execute


@pytest.fixture(scope="module")
def client():
    app = create_app()
    app.config.update(TESTING=True)
    return app.test_client()


def unique_email(prefix="pytest"):
    return f"{prefix}{int(time.time() * 1000)}@campusconnect.com"


def register_and_token(client, prefix="pytest"):
    email = unique_email(prefix)
    client.post(
        "/api/auth/register",
        json={"name": "Py Test", "email": email, "password": "secret123"}
    )
    response = client.post(
        "/api/auth/login",
        json={"email": email, "password": "secret123"}
    )
    return response.get_json()["token"], email


def test_health(client):
    # "/" serves the frontend HTML when it is present, so use the API
    # health endpoint (which always answers with JSON).
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.get_json()["success"] is True


def test_register_login_and_profile(client):
    token, email = register_and_token(client)

    headers = {"Authorization": f"Bearer {token}"}

    response = client.get("/api/students/me", headers=headers)
    assert response.status_code == 200
    assert response.get_json()["data"]["email"] == email


def test_protected_requires_token(client):
    response = client.get("/api/students/me")
    assert response.status_code == 401


def test_courses_public(client):
    response = client.get("/api/courses")
    assert response.status_code == 200
    assert isinstance(response.get_json(), list)


def test_attendance_flow(client):
    """Students read their attendance; only admins may record it."""

    token, email = register_and_token(client, "att")
    headers = {"Authorization": f"Bearer {token}"}

    # Marking attendance is an admin action: students get 403.
    response = client.post(
        "/api/attendance",
        json={"attendance_date": "2026-01-15", "status": "Present"},
        headers=headers
    )
    assert response.status_code == 403

    # Promote the account. Authorisation reads the live role from the
    # database, so an existing token immediately gains admin access too.
    execute("UPDATE users SET role = 'admin' WHERE email = %s", (email,))

    response = client.post(
        "/api/auth/login",
        json={"email": email, "password": "secret123"}
    )
    admin_headers = {
        "Authorization": f"Bearer {response.get_json()['token']}"
    }

    response = client.post(
        "/api/attendance",
        json={"attendance_date": "2026-01-15", "status": "Present"},
        headers=admin_headers
    )
    assert response.status_code == 201
    record_id = response.get_json()["data"]["id"]

    response = client.get("/api/attendance/summary", headers=headers)
    assert response.status_code == 200

    response = client.delete(
        f"/api/attendance/{record_id}", headers=admin_headers
    )
    assert response.status_code == 200


def test_admin_manages_another_students_attendance(client):
    """An admin can record and read activity for a chosen student."""

    student_token, _ = register_and_token(client, "target")
    student_headers = {"Authorization": f"Bearer {student_token}"}

    student_id = client.get(
        "/api/students/me", headers=student_headers
    ).get_json()["data"]["id"]

    _, admin_email = register_and_token(client, "manager")
    execute("UPDATE users SET role = 'admin' WHERE email = %s", (admin_email,))

    admin_token = client.post(
        "/api/auth/login",
        json={"email": admin_email, "password": "secret123"}
    ).get_json()["token"]
    admin_headers = {"Authorization": f"Bearer {admin_token}"}

    response = client.post(
        "/api/attendance",
        json={
            "user_id": student_id,
            "attendance_date": "2026-01-16",
            "status": "Present"
        },
        headers=admin_headers
    )
    assert response.status_code == 201
    record = response.get_json()["data"]
    assert record["user_id"] == student_id

    response = client.get(
        f"/api/attendance?user_id={student_id}", headers=admin_headers
    )
    assert response.status_code == 200
    assert any(row["id"] == record["id"] for row in response.get_json()["data"])

    # A student cannot use ?user_id to read someone else's records.
    response = client.get(
        "/api/attendance?user_id=999999", headers=student_headers
    )
    assert response.status_code == 200
    assert all(
        row["user_id"] == student_id for row in response.get_json()["data"]
    )

    response = client.delete(
        f"/api/attendance/{record['id']}", headers=admin_headers
    )
    assert response.status_code == 200


def test_chatbot_replies(client):
    token, _ = register_and_token(client, "chat")
    headers = {"Authorization": f"Bearer {token}"}

    response = client.post(
        "/api/chatbot/message",
        json={"message": "hello"},
        headers=headers
    )
    assert response.status_code == 200
    assert response.get_json()["data"]["reply"]


def test_assignment_submission_upload(client):
    """A student uploads a real file and can download it again."""

    student_token, _ = register_and_token(client, "uploader")
    student_headers = {"Authorization": f"Bearer {student_token}"}

    student_id = client.get(
        "/api/students/me", headers=student_headers
    ).get_json()["data"]["id"]

    _, admin_email = register_and_token(client, "uploadadmin")
    execute("UPDATE users SET role = 'admin' WHERE email = %s", (admin_email,))

    admin_token = client.post(
        "/api/auth/login",
        json={"email": admin_email, "password": "secret123"}
    ).get_json()["token"]
    admin_headers = {"Authorization": f"Bearer {admin_token}"}

    response = client.post(
        "/api/assignments",
        json={
            "user_id": student_id,
            "title": "Upload smoke test",
            "due_date": "2026-02-01"
        },
        headers=admin_headers
    )
    assert response.status_code == 201
    assignment_id = response.get_json()["data"]["id"]

    # Reject an executable before it ever reaches the uploads folder.
    response = client.post(
        f"/api/assignments/{assignment_id}/submit",
        data={"file": (io.BytesIO(b"MZ"), "payload.exe")},
        headers=student_headers
    )
    assert response.status_code == 400

    response = client.post(
        f"/api/assignments/{assignment_id}/submit",
        data={"file": (io.BytesIO(b"%PDF-1.4 test submission"), "homework.pdf")},
        headers=student_headers
    )
    assert response.status_code == 200

    saved = response.get_json()["data"]
    assert saved["status"] == "Submitted"
    assert saved["submission_file"].startswith(f"uploads/user_{student_id}/")
    assert saved["submission_file"].endswith("/homework.pdf")

    response = client.get(
        f"/api/assignments/{assignment_id}/submission", headers=student_headers
    )
    assert response.status_code == 200
    assert response.data.startswith(b"%PDF-1.4")

    # Another student may not download it.
    other_token, _ = register_and_token(client, "nosy")
    other_headers = {"Authorization": f"Bearer {other_token}"}

    response = client.get(
        f"/api/assignments/{assignment_id}/submission", headers=other_headers
    )
    assert response.status_code == 403

    # Deleting the assignment also removes the uploaded file.
    response = client.delete(
        f"/api/assignments/{assignment_id}", headers=admin_headers
    )
    assert response.status_code == 200
