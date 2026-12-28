# CampusConnect — Backend API

Flask + MySQL REST API for the **CampusConnect / AI College Companion** project.
The frontend is a separate static site; this folder contains **only the backend**.

---

## Tech stack

| Layer      | Choice                                             |
| ---------- | -------------------------------------------------- |
| Language   | Python 3.12                                        |
| Framework  | Flask 3.1                                          |
| Database   | MySQL 8 (raw SQL, no ORM)                          |
| DB driver  | `mysql-connector-python`                           |
| Auth       | JWT (`PyJWT`), passwords hashed with `Werkzeug`    |
| Config     | `python-dotenv` (`.env` file)                      |
| Server     | Werkzeug (dev) / gunicorn (production)             |

---

## Requirements

- Python 3.12+
- MySQL 8 running locally (default port `3306`)

---

## Setup (Windows / PowerShell)

```powershell
cd BCA\backend

# 1. Create and activate a virtual environment
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# 2. Install dependencies
pip install -r requirements.txt

# 3. Create your .env from the example and fill in your MySQL password
Copy-Item .env.example .env
notepad .env

# 4. Create the database and tables
python setup_schema.py

# 5. Run the server
python app.py
```

The API is then available at **http://127.0.0.1:5000**.

---

## Configuration (`.env`)

| Key               | Description                          |
| ----------------- | ------------------------------------ |
| `DB_HOST`         | MySQL host (e.g. `localhost`)        |
| `DB_USER`         | MySQL user (e.g. `root`)             |
| `DB_PASSWORD`     | MySQL password (empty for local dev) |
| `DB_NAME`         | Database name (`campusconnect`)      |
| `FLASK_ENV`       | `development` or `production`        |
| `FLASK_DEBUG`     | `True` / `False`                     |
| `SECRET_KEY`      | Flask secret key                     |
| `JWT_SECRET`      | Secret used to sign JWT tokens       |
| `JWT_EXPIRY_HOURS`| Token lifetime in hours (default 24) |
| `CORS_ORIGINS`    | Allowed CORS origins, or `*` (default) |
| `NVIDIA_API_KEY`  | NVIDIA NIM key for the chatbot (secret) |
| `CHATBOT_MODEL`   | Chatbot model (default `openai/gpt-oss-20b`) |
| `CHATBOT_TIMEOUT` | LLM request timeout in seconds (default 30) |
| `CHATBOT_REASONING_EFFORT` | Reasoning effort (default `low`) |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASSWORD` | SMTP account used for reset-code emails |
| `FORMSUBMIT_TO` | Relay inbox used when SMTP is not configured (no app password needed) |
| `OTP_DEV_MODE` | `true` returns the code in the response (local demos only) |

> `.env` is git-ignored. Never commit it.

---

## Project structure

```
backend/
├── app.py                  # App factory, blueprint registration, JSON provider
├── wsgi.py                 # WSGI entry point (production)
├── config.py               # Configuration classes
├── setup_schema.py         # Creates the database + tables from schema.sql
├── create_admin.py         # Creates/promotes an admin account (CLI)
├── seed_academics.py       # Seeds the courses + faculty curriculum
├── requirements.txt        # Runtime dependencies
├── requirements-dev.txt    # Dev dependencies (pytest)
├── Procfile                # gunicorn start command
├── database/
│   ├── db.py               # Connection + query helpers (query_all/one, execute)
│   └── schema.sql          # Full MySQL schema + sample data
├── models/
│   └── courses.py          # Data-access layer for courses
├── routes/                 # One blueprint per feature area
├── services/               # chatbot, notification, reminder services
├── utils/
│   ├── helpers.py          # success()/error() JSON helpers
│   ├── security.py         # JWT + @token_required / @admin_required
│   └── validators.py       # date/time/int validators
└── tests/
    ├── test_smoke.py       # pytest smoke tests
    └── e2e_api_test.ps1    # Full end-to-end API test (PowerShell)
```

Database access is centralised in `database/db.py`
(`query_all`, `query_one`, `execute`) and used directly by the route modules.
`models/courses.py` provides a small data-access layer for courses.

---

## Authentication

1. `POST /api/auth/register` — create an account (JSON: `name`, `email`, `password`).
2. `POST /api/auth/login` — returns a `token` and the `user` object.
3. Send the token on protected requests:

```
Authorization: Bearer <token>
```

Two decorators guard routes:

- `@token_required` — a valid JWT is required; sets `request.user_id` / `request.user_role`.
- `@admin_required` — additionally requires `role = 'admin'`.

### Forgot password (email OTP)

The login page's **Forgot password?** link runs a three-step flow:

1. `POST /api/auth/forgot-password` `{ "email": "..." }` — emails a 6-digit
   code (valid 10 minutes, one use only). The response is the same whether or
   not the email is registered.
2. `POST /api/auth/verify-otp` `{ "email": "...", "otp": "123456" }` — on
   success returns a short-lived `reset_token` (15 minutes).
3. `POST /api/auth/reset-password` `{ "reset_token": "...", "password": "..." }`
   — sets the new password and burns every outstanding code.

Only a hash of the code is stored (`password_reset_otps`), attempts are capped
at 5, and resends are limited to one per minute. Run
`python migrate_password_reset.py` once to create the table.

**Email delivery** uses SMTP (Gmail app password, Brevo, Mailtrap, ...)
when it is configured:

```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=you@gmail.com
SMTP_PASSWORD=<16-character Gmail app password>
SMTP_SECURITY=starttls
```

If SMTP is not configured, the app falls back to a **FormSubmit relay**
(the same approach MediStock uses), which needs no SMTP account:

```
FORMSUBMIT_TO=you@gmail.com
```

FormSubmit emails a one-time confirmation link to the relay inbox the
first time a message is sent — click it once and delivery starts. Each
message is copied to the student's registered address via `_cc`, so the
code reaches the real owner. The relay inbox also gets a copy, so use an
inbox you control. Verify either path with:

```
python send_test_mail.py you@gmail.com
```

Without SMTP and without `FORMSUBMIT_TO` the endpoint returns `503`. For
local demos only you can set `OTP_DEV_MODE=true`, which returns the code
in the API response instead of emailing it — **never enable that on a
public deployment**, since it would let anyone reset any account.

New users get the role `student`. There is **no built-in admin account** — use
`create_admin.py` to make one (it hashes the password the same way the app does):

```powershell
# interactive: prompts for the password
python create_admin.py -e you@example.com -n "Your Name"

# promote an existing account and reset its password
python create_admin.py -e you@example.com --update

# see who already exists and their roles
python create_admin.py --list
```

Or do it by hand in MySQL:

```sql
UPDATE campusconnect.users SET role = 'admin' WHERE email = 'you@example.com';
```

> The role is carried in the JWT, so log out and back in after promoting an
> account that is already signed in.

---

## API reference

### Auth — `/api/auth`
| Method | Path               | Auth | Description                        |
| ------ | ------------------ | ---- | ---------------------------------- |
| POST   | `/register`        | –    | Register a new user                |
| POST   | `/login`           | –    | Log in, returns JWT                |
| POST   | `/forgot-password` | –    | Email a 6-digit reset code         |
| POST   | `/verify-otp`      | –    | Check the code, returns reset token |
| POST   | `/reset-password`  | –    | Set a new password with that token |

### Students / profile — `/api/students`
| Method | Path        | Auth  | Description                 |
| ------ | ----------- | ----- | --------------------------- |
| GET    | `/me`       | token | My profile                  |
| PUT    | `/me`       | token | Update my profile           |
| GET    | ``          | admin | List all students           |
| GET    | `/<id>`     | admin | Get one student             |
| PUT    | `/<id>`     | admin | Update a student (incl. password) |

### Settings — `/api/settings`
| Method | Path | Auth  | Description        |
| ------ | ---- | ----- | ------------------ |
| GET    | ``   | token | Get my settings (`?user_id=` for admin) |
| PUT    | ``   | token | Update my settings (`user_id` for admin) |

### Courses — `/api/courses` (public)
| Method | Path              | Description                          |
| ------ | ----------------- | ------------------------------------ |
| GET    | ``                | List courses (`?program=&semester=`) |
| GET    | `/<id>`           | Get one course                       |

### Attendance — `/api/attendance`
| Method | Path        | Auth  | Description                    |
| ------ | ----------- | ----- | ------------------------------ |
| GET    | ``          | token | My attendance (`?course_id=&status=&from=&to=`; admin may add `user_id`) |
| GET    | `/summary`  | token | Percentage per course + overall (`?user_id=` for admin) |
| GET    | `/<id>`     | token | One record                      |
| POST   | ``          | admin | Record attendance (`user_id` picks the student) |
| PUT    | `/<id>`     | admin | Update record (incl. `user_id`) |
| DELETE | `/<id>`     | admin | Delete record                   |

### Timetable — `/api/timetable`
| Method | Path    | Auth  | Description        |
| ------ | ------- | ----- | ------------------ |
| GET    | ``      | token | My timetable (`?day=`) |
| GET    | `/<id>` | token | One entry          |
| POST   | ``      | token | Create entry       |
| PUT    | `/<id>` | token | Update entry       |
| DELETE | `/<id>` | token | Delete entry       |

### Assignments — `/api/assignments`
| Method | Path                    | Auth  | Description |
| ------ | ----------------------- | ----- | ----------- |
| GET    | ``                      | token | My assignments (`?status=`) |
| GET    | `/all`                  | admin | Every student's (`?user_id=&status=`) |
| GET    | `/<id>`                 | token | One assignment |
| POST   | ``                      | admin | Create (`user_id` selects the student) |
| PUT    | `/<id>`                 | admin | Update |
| POST   | `/<id>/submit`          | token | Upload + submit (multipart `file`, or JSON `submission_file`) |
| GET    | `/<id>/submission`      | token | Download the uploaded file (owner or admin) |
| DELETE | `/<id>`                 | admin | Delete (also removes the file) |

Student submissions accept the same file types as the library
(`pdf`, Office documents, text, images, `zip`) up to
`ASSIGNMENT_MAX_UPLOAD_BYTES` (default 10 MB). Files are stored under
`backend/uploads/user_<id>/assignments/assignment_<id>/` and the
database keeps a portable relative path. The folder is git-ignored.
On Render's free plan the filesystem is ephemeral, so uploads vanish on
redeploy unless you attach a persistent disk.

### Exams — `/api/exams`
| Method | Path    | Auth  | Description            |
| ------ | ------- | ----- | ---------------------- |
| GET    | ``      | token | My exams (`?upcoming=1`) |
| GET    | `/<id>` | token | One exam               |
| POST   | ``      | token | Create                 |
| PUT    | `/<id>` | token | Update                 |
| DELETE | `/<id>` | token | Delete                 |

### Results — `/api/results`
| Method | Path        | Auth  | Description             |
| ------ | ----------- | ----- | ----------------------- |
| GET    | ``          | token | My results (`?semester=`) |
| GET    | `/summary`  | token | GPA + average           |
| GET    | `/<id>`     | token | One result              |
| POST   | ``          | admin | Create                  |
| PUT    | `/<id>`     | admin | Update                  |
| DELETE | `/<id>`     | admin | Delete                  |

### Events — `/api/events`
| Method | Path    | Auth  | Description                  |
| ------ | ------- | ----- | ---------------------------- |
| GET    | ``      | –     | List (`?category=&upcoming=1`) |
| GET    | `/<id>` | –     | One event                    |
| POST   | ``      | admin | Create                       |
| PUT    | `/<id>` | admin | Update                       |
| DELETE | `/<id>` | admin | Delete                       |

### Faculty — `/api/faculty`
| Method | Path    | Auth  | Description              |
| ------ | ------- | ----- | ------------------------ |
| GET    | ``      | –     | List (`?department=`)    |
| GET    | `/<id>` | –     | One faculty member       |
| POST   | ``      | admin | Create                   |
| PUT    | `/<id>` | admin | Update                   |
| DELETE | `/<id>` | admin | Delete                   |

### Campus — `/api/campus`
| Method | Path    | Auth  | Description            |
| ------ | ------- | ----- | ---------------------- |
| GET    | ``      | –     | List (`?category=`)    |
| GET    | `/<id>` | –     | One facility           |
| POST   | ``      | admin | Create                 |
| PUT    | `/<id>` | admin | Update                 |
| DELETE | `/<id>` | admin | Delete                 |

### Placements — `/api/placements`
| Method | Path    | Auth  | Description                     |
| ------ | ------- | ----- | ------------------------------- |
| GET    | ``      | –     | List (`?q=&open=1`)             |
| GET    | `/<id>` | –     | One placement                   |
| POST   | ``      | admin | Create                          |
| PUT    | `/<id>` | admin | Update                          |
| DELETE | `/<id>` | admin | Delete                          |

### Applications — `/api/applications`
| Method | Path    | Auth  | Description                          |
| ------ | ------- | ----- | ------------------------------------ |
| GET    | ``      | token | My applications (`?all=1` / `?user_id=` for admin) |
| GET    | `/<id>` | token | One application                      |
| POST   | ``      | token | Apply (`placement_id`, `cover_note`; admin may set `user_id`, `status`) |
| PUT    | `/<id>` | admin | Update status, placement or student  |
| DELETE | `/<id>` | token | Withdraw                             |

### Notifications — `/api/notifications`
| Method | Path             | Auth  | Description              |
| ------ | ---------------- | ----- | ------------------------ |
| GET    | ``               | token | My notifications (`?unread=1`) |
| GET    | `/unread-count`  | token | Unread count             |
| PUT    | `/<id>/read`     | token | Mark one as read         |
| PUT    | `/read-all`      | token | Mark all as read         |
| POST   | ``               | admin | Create for one user      |
| POST   | `/broadcast`     | admin | Send to all students     |
| DELETE | `/<id>`          | token | Delete                   |

### Library / documents — `/api/library`
| Method | Path               | Auth  | Description                     |
| ------ | ------------------ | ----- | ------------------------------- |
| GET    | `/documents`       | token | My documents (`?user_id=` for admin) |
| GET    | `/documents/<id>`  | token | One document                    |
| POST   | `/documents`       | token | Add (JSON or multipart `file`; admin may set `user_id`) |
| PUT    | `/documents/<id>`  | admin | Rename, retype or reassign      |
| DELETE | `/documents/<id>`  | token | Delete (owner or admin)         |

### Lost & found — `/api/lost-found`
| Method | Path    | Auth  | Description                                |
| ------ | ------- | ----- | ------------------------------------------ |
| GET    | ``      | –     | List (`?item_type=&status=&q=`)            |
| GET    | `/<id>` | –     | One item                                   |
| POST   | ``      | token | Report an item                             |
| PUT    | `/<id>` | token | Update (owner or admin)                    |
| DELETE | `/<id>` | token | Delete (owner or admin)                    |

### Complaints — `/api/complaints`
| Method | Path    | Auth  | Description                       |
| ------ | ------- | ----- | --------------------------------- |
| GET    | ``      | token | Mine (`?all=1&status=&user_id=` for admin) |
| GET    | `/<id>` | token | One complaint                     |
| POST   | ``      | token | Submit a complaint (admin may set `user_id`, `status`) |
| PUT    | `/<id>` | admin | Respond / change status or student |
| DELETE | `/<id>` | admin | Delete                            |

### Feedback — `/api/feedback`
| Method | Path        | Auth  | Description         |
| ------ | ----------- | ----- | ------------------- |
| POST   | ``          | token | Submit feedback (admin may set `user_id`) |
| GET    | ``          | token | My feedback (`?all=1` / `?user_id=` for admin) |
| GET    | `/summary`  | admin | Average + recent    |
| PUT    | `/<id>`     | admin | Update rating, message or student |
| DELETE | `/<id>`     | admin | Delete              |

### Admin — `/api/admin`
| Method | Path                    | Auth  | Description          |
| ------ | ----------------------- | ----- | -------------------- |
| GET    | `/stats`                | admin | Dashboard counts     |
| GET    | `/users`                | admin | List users (`?role=`) |
| PUT    | `/users/<id>/role`      | admin | Change a user's role |
| DELETE | `/users/<id>`           | admin | Delete a user        |

### Academics — `/api/academics`
| Method | Path        | Auth  | Description                       |
| ------ | ----------- | ----- | --------------------------------- |
| GET    | `/overview` | token | Dashboard aggregate for a student |

### Chatbot — `/api/chatbot`
| Method | Path        | Auth  | Description                    |
| ------ | ----------- | ----- | ------------------------------ |
| POST   | `/message`  | token | Send a message, get a reply    |
| GET    | `/history`  | token | My chat history                |
| DELETE | `/history`  | token | Clear my chat history          |

The chatbot tries **GPT-OSS 20B** on the NVIDIA NIM API
(`https://integrate.api.nvidia.com/v1`) first, feeding it the student's live
data (attendance, assignments, exams, timetable) so it can guide them in-app.
The reply is returned in `data.reply` (with `data.intent = "llm"`). If
`NVIDIA_API_KEY` is unset, or the model errors/times out, it falls back to a
built-in rule-based assistant, so the endpoint always answers.

### Admin student activity

Admins can target any student on the per-student write endpoints by passing
`user_id` (assignments, exams, results, timetable, notifications, attendance,
applications, complaints, feedback, documents and settings all support it),
and the list endpoints accept `?user_id=` to filter by student.

The frontend exposes the same capability in two places:

- **Admin console → Student activity** (`admin.html#activity`) — one student
  picker with tabs for profile, attendance, assignments, exams, results,
  timetable, notifications, applications, complaints, feedback, documents
  and settings.
- **Content pages** — attendance, documents and placement show an
  "Admin · Manage …" section that mounts the same CRUD table inline. Both
  are driven by `frontend/js/admin-activity.js` and render only for admins.

---

## Testing

**pytest smoke tests**

```powershell
.\.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
python -m pytest tests -q
```

**Full end-to-end test** (starts against a running server on port 5000)

```powershell
python app.py                 # in one terminal
powershell -File tests\e2e_api_test.ps1   # in another
```

The E2E script exercises every module (auth, profile, settings, courses,
attendance, timetable, assignments, exams, results, events, faculty, campus,
placements, applications, notifications, library, lost & found, complaints,
feedback, admin, academics and the chatbot).

---

## Deployment

### PythonAnywhere (free tier)

1. Upload the `backend` folder (or clone your repo).
2. Create a virtualenv and `pip install -r requirements.txt`.
3. Add a **MySQL** database from the *Databases* tab, then set those values in `.env`.
4. `python setup_schema.py` to create the tables.
5. Create a **Web app** (Manual config → Flask) and point the WSGI file at `wsgi.py`:

   ```python
   import sys
   path = "/home/<username>/BCA/backend"
   if path not in sys.path:
       sys.path.insert(0, path)
   from app import app as application
   ```

6. Reload the web app.

### Render / other hosts

- Build: `pip install -r requirements.txt`
- Start: `gunicorn app:app` (already in the `Procfile`)
- Use a managed MySQL (e.g. Aiven free tier) and set the DB variables in the
  host's environment settings.

> In production set `FLASK_ENV=production`, `FLASK_DEBUG=False`, and strong
> `SECRET_KEY` / `JWT_SECRET` values.

---

## Notes

- The `/api/courses` endpoint returns a **plain JSON array** (the frontend
  consumes it directly). Every other endpoint returns an envelope:
  `{"success": true, "data": ...}` or `{"success": false, "message": ...}`.
- Dates are returned as `YYYY-MM-DD`, times as `HH:MM:SS`.
- The `models/` folder still contains the original empty placeholder files;
  all data access lives in `database/db.py`, the route modules and
  `models/courses.py`.
