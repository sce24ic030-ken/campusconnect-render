/* =========================================================
   admin-activity.js — admin CRUD for every part of a student's
   CampusConnect activity.

   Two ways to use this file:

     1. Admin console (per-student panel)
        CCAdminActivity.init() mounts a student picker plus
        tabs for profile, attendance, assignments, exams,
        results, timetable, notifications, applications,
        complaints, feedback, documents and settings.

     2. Any content page (embedded manager)
        CCAdminActivity.createManager(el, "attendance")
        draws a self-contained table with Add / Edit / Delete
        for that one dataset.

   Load AFTER js/cc-session.js. The module is admin-only: it
   never renders controls for a student account.
   ========================================================= */
(function () {
    "use strict";

    var SETTINGS_LANGUAGES = ["English", "Hindi", "Marathi"];

    var ATTENDANCE_STATUSES = ["Present", "Absent", "Late"];

    var ASSIGNMENT_STATUSES = ["Pending", "Submitted", "Graded"];

    var EXAM_TYPES = ["Theory", "Practical", "Viva", "Internal", "External"];

    var RESULT_STATUSES = ["Published", "Draft"];

    var DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday",
                "Friday", "Saturday", "Sunday"];

    var NOTIFICATION_TYPES = ["Academic", "Examination", "Campus",
                              "Placement", "Events", "General"];

    var APPLICATION_STATUSES = ["Applied", "Shortlisted", "Interview",
                                "Selected", "Rejected", "Withdrawn"];

    var COMPLAINT_CATEGORIES = ["Academic", "Infrastructure", "Technology",
                                "Facilities", "Administration", "Transport",
                                "Hostel", "Other"];

    var COMPLAINT_STATUSES = ["Pending", "In Progress", "Resolved", "Rejected"];

    var COMPLAINT_PRIORITIES = ["Low", "Medium", "High"];

    var ROLES = ["student", "faculty", "admin"];

    var COURSE_OPTIONS = [
        { value: "", label: "Not set" },
        { value: "BCA", label: "BCA — Computer Applications" },
        { value: "BBA", label: "BBA — Business Administration" },
        { value: "BCOM", label: "B.Com — Bachelor of Commerce" }
    ];

    var SEMESTER_OPTIONS = [{ value: "", label: "Not set" }];

    (function () {
        for (var i = 1; i <= 8; i++) {
            SEMESTER_OPTIONS.push({
                value: String(i),
                label: "Semester " + i
            });
        }
    })();

    /* =========================================================
       SMALL HELPERS
       ========================================================= */

    function esc(value) {
        return String(value === null || value === undefined ? "" : value)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function str(value) {
        return String(value === null || value === undefined ? "" : value).trim();
    }

    function num(value) {
        if (value === null || value === undefined || value === "") { return null; }
        var n = Number(value);
        return isNaN(n) ? null : n;
    }

    function truthy(value) {
        return value === true || value === 1 || value === "1" ||
            value === "true" || value === "True";
    }

    function text(value, fallback) {
        var v = str(value);
        return v ? v : (fallback || "—");
    }

    function truncate(value, length) {
        var v = str(value);
        if (v.length <= length) { return v || "—"; }
        return v.slice(0, length - 1) + "…";
    }

    /* MySQL dates arrive as RFC strings ("Wed, 01 Jan 2025 00:00:00 GMT")
       or plain "2025-01-01" values depending on the driver. Normalise both
       for display and for <input type="date">. */
    function isoDate(value) {
        if (!value) { return ""; }
        var raw = String(value);
        var match = raw.match(/^(\d{4}-\d{2}-\d{2})/);
        if (match) { return match[1]; }
        var parsed = new Date(raw);
        if (isNaN(parsed.getTime())) { return ""; }
        var month = String(parsed.getMonth() + 1);
        var day = String(parsed.getDate());
        if (month.length < 2) { month = "0" + month; }
        if (day.length < 2) { day = "0" + day; }
        return parsed.getFullYear() + "-" + month + "-" + day;
    }

    function isoTime(value) {
        if (!value) { return ""; }
        var match = String(value).match(/(\d{2}:\d{2})/);
        return match ? match[1] : String(value);
    }

    var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    function prettyDate(value) {
        var iso = isoDate(value);
        if (!iso) { return "—"; }
        var parts = iso.split("-");
        return parts[2] + " " + (MONTHS[Number(parts[1]) - 1] || parts[1]) +
            " " + parts[0];
    }

    function prettyDateTime(value) {
        if (!value) { return "—"; }
        var raw = String(value);
        var date = isoDate(raw);
        if (!date) { return raw; }
        var time = raw.match(/(\d{2}:\d{2})/);
        return prettyDate(date) + (time ? " " + time[1] : "");
    }

    function timeRange(start, end) {
        var a = isoTime(start);
        var b = isoTime(end);
        if (!a && !b) { return "—"; }
        return (a || "—") + " – " + (b || "—");
    }

    function courseLabel(row) {
        var code = str(row && row.course_code);
        var name = str(row && row.course_name);
        if (code && name) { return code + " — " + name; }
        return name || code || "—";
    }

    function statusTone(value) {
        var v = str(value).toLowerCase();
        if (v === "present" || v === "published" || v === "graded" ||
            v === "verified" || v === "resolved" || v === "selected" ||
            v === "submitted" || v === "shortlisted") {
            return "good";
        }
        if (v === "absent" || v === "rejected" || v === "withdrawn") {
            return "bad";
        }
        if (v === "late" || v === "pending" || v === "draft" ||
            v === "in progress" || v === "interview") {
            return "warn";
        }
        return "";
    }

    /* =========================================================
       API + CACHES
       ========================================================= */

    function api(path, options) {
        options = options || {};

        var headers = {};
        var token = (window.CC && CC.token && CC.token()) || "";
        if (token) { headers.Authorization = "Bearer " + token; }

        var body;

        if (options.form) {
            /* Let the browser set the multipart boundary. */
            body = options.form;
        } else if (options.body !== undefined) {
            headers["Content-Type"] = "application/json";
            body = JSON.stringify(options.body);
        }

        var url = window.ccApi ? window.ccApi(path) : path;

        return fetch(url, {
            method: options.method || "GET",
            headers: headers,
            body: body
        }).then(function (response) {
            return response.json()
                .catch(function () { return {}; })
                .then(function (data) {
                    return { ok: response.ok, status: response.status, data: data };
                });
        });
    }

    function listData(res) {
        if (!res || !res.data) { return []; }
        if (Array.isArray(res.data)) { return res.data; }
        if (Array.isArray(res.data.data)) { return res.data.data; }
        return [];
    }

    function apiMessage(res) {
        var data = res && res.data;
        return (data && (data.message || data.error)) || "Request failed";
    }

    function succeeded(res) {
        return !!res && res.ok && !(res.data && res.data.success === false);
    }

    var USERS_CACHE = null;
    var USERS_PROMISE = null;
    var COURSES_CACHE = null;
    var COURSES_PROMISE = null;
    var PLACEMENTS_CACHE = null;
    var PLACEMENTS_PROMISE = null;

    function loadUsers(force) {
        if (force) { USERS_CACHE = null; USERS_PROMISE = null; }
        if (USERS_CACHE) { return Promise.resolve(USERS_CACHE); }
        if (USERS_PROMISE) { return USERS_PROMISE; }

        USERS_PROMISE = api("/api/admin/users").then(function (res) {
            var rows = listData(res);
            var students = rows.filter(function (u) {
                return str(u.role).toLowerCase() === "student";
            });

            /* If a database has no student rows yet, show everyone so the
               admin is never stuck with an empty picker. */
            USERS_CACHE = students.length ? students : rows;
            USERS_CACHE.sort(function (a, b) {
                return str(a.name).localeCompare(str(b.name));
            });
            return USERS_CACHE;
        }).catch(function () {
            USERS_CACHE = [];
            return USERS_CACHE;
        });

        return USERS_PROMISE;
    }

    function loadCourses() {
        if (COURSES_CACHE) { return Promise.resolve(COURSES_CACHE); }
        if (COURSES_PROMISE) { return COURSES_PROMISE; }

        COURSES_PROMISE = api("/api/courses").then(function (res) {
            COURSES_CACHE = listData(res);
            return COURSES_CACHE;
        }).catch(function () {
            COURSES_CACHE = [];
            return COURSES_CACHE;
        });

        return COURSES_PROMISE;
    }

    function loadPlacements() {
        if (PLACEMENTS_CACHE) { return Promise.resolve(PLACEMENTS_CACHE); }
        if (PLACEMENTS_PROMISE) { return PLACEMENTS_PROMISE; }

        PLACEMENTS_PROMISE = api("/api/placements").then(function (res) {
            PLACEMENTS_CACHE = listData(res);
            return PLACEMENTS_CACHE;
        }).catch(function () {
            PLACEMENTS_CACHE = [];
            return PLACEMENTS_CACHE;
        });

        return PLACEMENTS_PROMISE;
    }

    function resetCaches() {
        USERS_CACHE = null;
        USERS_PROMISE = null;
        COURSES_CACHE = null;
        COURSES_PROMISE = null;
        PLACEMENTS_CACHE = null;
        PLACEMENTS_PROMISE = null;
    }

    /* =========================================================
       DATASET REGISTRY
       ========================================================= */

    function allUsersParam(studentId) {
        return studentId ? "?user_id=" + encodeURIComponent(studentId) : "";
    }

    var DATASETS = {

        attendance: {
            label: "Attendance",
            singular: "attendance record",
            api: "/api/attendance",
            list: function (sid) {
                return "/api/attendance" + allUsersParam(sid);
            },
            fields: [
                { name: "course_id", label: "Course", type: "courses" },
                { name: "attendance_date", label: "Date", type: "date", required: true },
                { name: "status", label: "Status", type: "select", options: ATTENDANCE_STATUSES, required: true }
            ],
            columns: [
                { label: "Date", value: function (r) { return prettyDate(r.attendance_date); } },
                { label: "Course", value: function (r) { return courseLabel(r); } },
                { label: "Status", value: function (r) { return r.status; }, badge: true }
            ],
            defaults: { status: "Present" },
            toPayload: function (v) {
                return {
                    user_id: num(v.user_id),
                    course_id: num(v.course_id),
                    attendance_date: v.attendance_date,
                    status: v.status
                };
            }
        },

        assignments: {
            label: "Assignments",
            singular: "assignment",
            api: "/api/assignments",
            list: function (sid) {
                return "/api/assignments/all" + allUsersParam(sid);
            },
            fields: [
                { name: "title", label: "Title", type: "text", required: true },
                { name: "course_id", label: "Course", type: "courses" },
                { name: "due_date", label: "Due date", type: "date" },
                { name: "status", label: "Status", type: "select", options: ASSIGNMENT_STATUSES, required: true },
                { name: "description", label: "Description", type: "textarea" }
            ],
            columns: [
                { label: "Title", value: function (r) { return r.title; } },
                { label: "Course", value: function (r) { return courseLabel(r); } },
                { label: "Due", value: function (r) { return prettyDate(r.due_date); } },
                { label: "Status", value: function (r) { return r.status; }, badge: true }
            ],
            defaults: { status: "Pending" },
            toPayload: function (v) {
                return {
                    user_id: num(v.user_id),
                    course_id: num(v.course_id),
                    title: v.title,
                    description: v.description,
                    due_date: v.due_date || null,
                    status: v.status
                };
            }
        },

        exams: {
            label: "Exams",
            singular: "exam",
            api: "/api/exams",
            list: function (sid) {
                return "/api/exams" + allUsersParam(sid);
            },
            fields: [
                { name: "exam_name", label: "Exam name", type: "text", required: true },
                { name: "course_id", label: "Course", type: "courses" },
                { name: "exam_date", label: "Date", type: "date" },
                { name: "start_time", label: "Start time", type: "time" },
                { name: "end_time", label: "End time", type: "time" },
                { name: "room", label: "Room", type: "text" },
                { name: "exam_type", label: "Type", type: "select", options: EXAM_TYPES }
            ],
            columns: [
                { label: "Exam", value: function (r) { return r.exam_name; } },
                { label: "Course", value: function (r) { return courseLabel(r); } },
                { label: "Date", value: function (r) { return prettyDate(r.exam_date); } },
                { label: "Time", value: function (r) { return timeRange(r.start_time, r.end_time); } },
                { label: "Room", value: function (r) { return text(r.room); } },
                { label: "Type", value: function (r) { return r.exam_type; }, badge: true }
            ],
            defaults: { exam_type: "Theory" },
            toPayload: function (v) {
                return {
                    user_id: num(v.user_id),
                    course_id: num(v.course_id),
                    exam_name: v.exam_name,
                    exam_date: v.exam_date || null,
                    start_time: v.start_time || null,
                    end_time: v.end_time || null,
                    room: v.room,
                    exam_type: v.exam_type
                };
            }
        },

        results: {
            label: "Results",
            singular: "result",
            api: "/api/results",
            list: function (sid) {
                return "/api/results" + allUsersParam(sid);
            },
            fields: [
                { name: "subject", label: "Subject", type: "text", required: true },
                { name: "course_code", label: "Course code", type: "text" },
                { name: "semester", label: "Semester", type: "text" },
                { name: "marks", label: "Marks", type: "number" },
                { name: "max_marks", label: "Maximum marks", type: "number" },
                { name: "grade", label: "Grade", type: "text", placeholder: "Leave blank to auto-calculate" },
                { name: "result_status", label: "Status", type: "select", options: RESULT_STATUSES }
            ],
            columns: [
                { label: "Subject", value: function (r) { return r.subject; } },
                { label: "Code", value: function (r) { return text(r.course_code); } },
                { label: "Semester", value: function (r) { return text(r.semester); } },
                {
                    label: "Marks",
                    value: function (r) {
                        if (r.marks === null || r.marks === undefined) { return "—"; }
                        return r.marks + " / " + (r.max_marks || 100);
                    }
                },
                { label: "Grade", value: function (r) { return r.grade; }, badge: true },
                { label: "Status", value: function (r) { return r.result_status; }, badge: true }
            ],
            defaults: { max_marks: "100", result_status: "Published" },
            toPayload: function (v) {
                return {
                    user_id: num(v.user_id),
                    course_code: v.course_code,
                    subject: v.subject,
                    semester: v.semester,
                    marks: num(v.marks),
                    max_marks: num(v.max_marks),
                    grade: v.grade || null,
                    result_status: v.result_status
                };
            }
        },

        timetable: {
            label: "Timetable",
            singular: "timetable entry",
            api: "/api/timetable",
            list: function (sid) {
                return "/api/timetable" + allUsersParam(sid);
            },
            fields: [
                { name: "day", label: "Day", type: "select", options: DAYS, required: true },
                { name: "start_time", label: "Start time", type: "time", required: true },
                { name: "end_time", label: "End time", type: "time", required: true },
                { name: "course_id", label: "Course", type: "courses" },
                { name: "room", label: "Room", type: "text" },
                { name: "faculty_name", label: "Faculty", type: "text" }
            ],
            columns: [
                { label: "Day", value: function (r) { return r.day; } },
                { label: "Time", value: function (r) { return timeRange(r.start_time, r.end_time); } },
                { label: "Course", value: function (r) { return courseLabel(r); } },
                { label: "Room", value: function (r) { return text(r.room); } },
                { label: "Faculty", value: function (r) { return text(r.faculty_name); } }
            ],
            defaults: { day: "Monday" },
            toPayload: function (v) {
                return {
                    user_id: num(v.user_id),
                    course_id: num(v.course_id),
                    day: v.day,
                    start_time: v.start_time,
                    end_time: v.end_time,
                    room: v.room,
                    faculty_name: v.faculty_name
                };
            }
        },

        notifications: {
            label: "Notifications",
            singular: "notification",
            api: "/api/notifications",
            list: function (sid) {
                return "/api/notifications" + allUsersParam(sid);
            },
            fields: [
                { name: "title", label: "Title", type: "text", required: true },
                { name: "message", label: "Message", type: "textarea", required: true },
                { name: "type", label: "Category", type: "select", options: NOTIFICATION_TYPES }
            ],
            columns: [
                { label: "Title", value: function (r) { return r.title; } },
                { label: "Message", value: function (r) { return truncate(r.message, 70); } },
                { label: "Category", value: function (r) { return r.type; }, badge: true },
                {
                    label: "Read",
                    value: function (r) { return truthy(r.is_read) ? "Read" : "Unread"; },
                    badge: true
                },
                { label: "Sent", value: function (r) { return prettyDateTime(r.created_at); } }
            ],
            defaults: { type: "General" },
            toPayload: function (v) {
                return {
                    user_id: num(v.user_id),
                    title: v.title,
                    message: v.message,
                    type: v.type
                };
            }
        },

        applications: {
            label: "Applications",
            singular: "application",
            api: "/api/applications",
            list: function (sid) {
                return "/api/applications" + allUsersParam(sid);
            },
            fields: [
                { name: "placement_id", label: "Placement", type: "placements", required: true },
                { name: "status", label: "Status", type: "select", options: APPLICATION_STATUSES },
                { name: "cover_note", label: "Cover note", type: "textarea" }
            ],
            columns: [
                { label: "Company", value: function (r) { return r.company_name; } },
                { label: "Role", value: function (r) { return text(r.job_role); } },
                { label: "Package", value: function (r) { return text(r.package); } },
                { label: "Status", value: function (r) { return r.status; }, badge: true },
                { label: "Applied", value: function (r) { return prettyDateTime(r.applied_at); } }
            ],
            defaults: { status: "Applied" },
            toPayload: function (v) {
                return {
                    user_id: num(v.user_id),
                    placement_id: num(v.placement_id),
                    status: v.status,
                    cover_note: v.cover_note
                };
            }
        },

        complaints: {
            label: "Complaints",
            singular: "complaint",
            api: "/api/complaints",
            list: function (sid) {
                return sid
                    ? "/api/complaints?user_id=" + encodeURIComponent(sid)
                    : "/api/complaints?all=1";
            },
            fields: [
                { name: "subject", label: "Subject", type: "text", required: true },
                { name: "description", label: "Description", type: "textarea", required: true },
                { name: "category", label: "Category", type: "select", options: COMPLAINT_CATEGORIES },
                { name: "location", label: "Location", type: "text" },
                { name: "priority", label: "Priority", type: "select", options: COMPLAINT_PRIORITIES },
                { name: "status", label: "Status", type: "select", options: COMPLAINT_STATUSES },
                { name: "response", label: "Admin response", type: "textarea" }
            ],
            columns: [
                { label: "Subject", value: function (r) { return r.subject; } },
                { label: "Category", value: function (r) { return r.category; }, badge: true },
                { label: "Priority", value: function (r) { return r.priority; }, badge: true },
                { label: "Status", value: function (r) { return r.status; }, badge: true },
                { label: "Filed", value: function (r) { return prettyDateTime(r.created_at); } }
            ],
            defaults: { category: "Other", priority: "Medium", status: "Pending" },
            toPayload: function (v) {
                return {
                    user_id: num(v.user_id),
                    subject: v.subject,
                    description: v.description,
                    category: v.category,
                    location: v.location,
                    priority: v.priority,
                    status: v.status,
                    response: v.response
                };
            }
        },

        feedback: {
            label: "Feedback",
            singular: "feedback entry",
            api: "/api/feedback",
            list: function (sid) {
                return sid
                    ? "/api/feedback?user_id=" + encodeURIComponent(sid)
                    : "/api/feedback?all=1";
            },
            fields: [
                { name: "rating", label: "Rating (1–5)", type: "number", required: true },
                { name: "message", label: "Message", type: "textarea" }
            ],
            columns: [
                {
                    label: "Rating",
                    value: function (r) { return "★ " + text(r.rating); },
                    badge: true
                },
                { label: "Message", value: function (r) { return truncate(r.message, 80); } },
                { label: "Submitted", value: function (r) { return prettyDateTime(r.created_at); } }
            ],
            defaults: { rating: "5" },
            toPayload: function (v) {
                return {
                    user_id: num(v.user_id),
                    rating: num(v.rating),
                    message: v.message
                };
            }
        },

        documents: {
            label: "Documents",
            singular: "document",
            api: "/api/library/documents",
            upload: true,
            list: function (sid) {
                return "/api/library/documents" + allUsersParam(sid);
            },
            fields: [
                { name: "document_name", label: "Document name", type: "text", required: true },
                { name: "document_type", label: "Type", type: "text", placeholder: "PDF, Marksheet, ID…" },
                { name: "file", label: "Upload file", type: "file", createOnly: true }
            ],
            columns: [
                { label: "Document", value: function (r) { return r.document_name; } },
                { label: "Type", value: function (r) { return r.document_type; }, badge: true },
                { label: "File", value: function (r) { return text(r.file_path); } },
                { label: "Uploaded", value: function (r) { return prettyDateTime(r.uploaded_at); } }
            ],
            toPayload: function (v) {
                return {
                    user_id: num(v.user_id),
                    document_name: v.document_name,
                    document_type: v.document_type
                };
            }
        }
    };

    var USER_FIELD = {
        name: "user_id",
        label: "Student",
        type: "users",
        required: true
    };

    /* =========================================================
       STYLES
       ========================================================= */

    function injectStyles() {
        if (document.getElementById("aaStyles")) { return; }

        var css = [
            /* ---- console shell ---- */
            '.aa-console{display:block;}',
            '.aa-picker{display:flex;flex-wrap:wrap;align-items:flex-end;gap:14px;',
            '    background:#fff;border:1px solid #e6e9f4;border-radius:14px;',
            '    padding:14px 18px;margin-bottom:16px;}',
            '.aa-picker-field{display:flex;flex-direction:column;gap:5px;}',
            '.aa-picker-field label{font-size:11px;font-weight:700;letter-spacing:.5px;',
            '    text-transform:uppercase;color:#7b839d;}',
            '.aa-picker select{min-width:280px;padding:9px 11px;border:1px solid #dfe3f2;',
            '    border-radius:9px;font-size:14px;font-family:inherit;background:#fff;color:#17203a;}',
            '.aa-picker-meta{font-size:12.5px;color:#7b839d;padding-bottom:10px;}',
            '.aa-picker-meta b{display:block;color:#17203a;font-size:14px;}',

            '.aa-tabs{display:flex;flex-wrap:wrap;gap:7px;margin-bottom:16px;}',
            '.aa-tab{border:1px solid #dfe3f2;background:#fff;color:#3a4160;',
            '    padding:8px 14px;border-radius:999px;font-weight:700;font-size:12.5px;',
            '    cursor:pointer;font-family:inherit;}',
            '.aa-tab:hover{border-color:#b9c7fb;color:#2f5bd8;}',
            '.aa-tab.active{background:#3b6ef6;border-color:#3b6ef6;color:#fff;',
            '    box-shadow:0 4px 14px rgba(59,110,246,.32);}',

            /* ---- manager ---- */
            '.aa-manager{display:block;}',
            '.aa-toolbar{display:flex;flex-wrap:wrap;justify-content:space-between;',
            '    align-items:center;gap:10px;margin-bottom:12px;}',
            '.aa-toolbar-left{display:flex;flex-wrap:wrap;align-items:center;gap:10px;}',
            '.aa-toolbar-right{display:flex;align-items:center;gap:8px;}',
            '.aa-inline-label{font-size:12px;font-weight:700;color:#7b839d;',
            '    display:flex;align-items:center;gap:7px;text-transform:uppercase;letter-spacing:.4px;}',
            '.aa-inline-label select{padding:7px 10px;border:1px solid #dfe3f2;border-radius:8px;',
            '    font-size:13px;font-family:inherit;font-weight:600;color:#17203a;background:#fff;',
            '    text-transform:none;letter-spacing:0;}',
            '.aa-chip{background:#eef3ff;color:#2f5bd8;border-radius:999px;',
            '    padding:5px 13px;font-size:12px;font-weight:700;}',
            '.aa-count{font-size:12px;color:#7b839d;}',

            '.aa-btn{padding:8px 14px;border-radius:9px;cursor:pointer;',
            '    font-family:inherit;font-size:12.5px;font-weight:700;',
            '    border:1px solid transparent;box-shadow:0 2px 8px rgba(15,23,42,.08);}',
            '.aa-btn.primary{background:#3b6ef6;color:#fff;}',
            '.aa-btn.primary:hover{background:#2f5bd8;}',
            '.aa-btn.ghost{background:#fff;border-color:#dfe3f2;color:#3a4160;}',
            '.aa-btn.ghost:hover{border-color:#b9c7fb;color:#2f5bd8;}',
            '.aa-btn.sm{padding:5px 11px;font-size:11.5px;box-shadow:none;}',
            '.aa-btn.danger{background:#fff;border-color:#f1c9d1;color:#c1394f;}',
            '.aa-btn.danger:hover{background:#fff2f5;}',
            '.aa-btn:disabled{opacity:.6;cursor:not-allowed;}',

            '.aa-table-wrap{border:1px solid #e6e9f4;border-radius:13px;',
            '    overflow:auto;background:#fff;}',
            '.aa-table{width:100%;border-collapse:collapse;font-size:13px;}',
            '.aa-table th{text-align:left;padding:11px 13px;background:#f6f8ff;',
            '    color:#7b839d;font-size:10.5px;text-transform:uppercase;',
            '    letter-spacing:.6px;white-space:nowrap;}',
            '.aa-table td{padding:11px 13px;border-top:1px solid #eef1f9;',
            '    color:#2a3352;vertical-align:top;}',
            '.aa-table tr:hover td{background:#fafbff;}',
            '.aa-table .aa-actions{white-space:nowrap;text-align:right;}',
            '.aa-table .aa-actions .aa-btn{margin-left:5px;}',

            '.aa-badge{display:inline-block;padding:2px 9px;border-radius:999px;',
            '    background:#eef1f9;color:#5b6480;font-size:11px;font-weight:700;',
            '    white-space:nowrap;}',
            '.aa-badge.good{background:#e6f7ee;color:#1c8a4c;}',
            '.aa-badge.warn{background:#fff5df;color:#a86a00;}',
            '.aa-badge.bad{background:#ffe9ed;color:#c1394f;}',

            '.aa-empty{padding:30px 18px;text-align:center;color:#7b839d;',
            '    font-size:13px;border:1px dashed #dfe3f2;border-radius:13px;background:#fbfcff;}',
            '.aa-empty b{display:block;color:#3a4160;font-size:14px;margin-bottom:4px;}',
            '.aa-loading{padding:26px;text-align:center;color:#7b839d;font-size:13px;}',

            /* ---- inline forms (profile / settings) ---- */
            '.aa-form-card{background:#fff;border:1px solid #e6e9f4;border-radius:14px;',
            '    padding:20px 22px;}',
            '.aa-form-head{display:flex;justify-content:space-between;align-items:flex-start;',
            '    gap:16px;margin-bottom:6px;}',
            '.aa-form-head h3{margin:0;font-size:17px;color:#17203a;}',
            '.aa-form-head p{margin:4px 0 0;font-size:12.5px;color:#7b839d;}',
            '.aa-form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;}',
            '.aa-form-grid .aa-field{display:flex;flex-direction:column;}',
            '.aa-form-grid .aa-field.full{grid-column:1 / -1;}',
            '.aa-field label{display:block;font-size:11px;font-weight:700;letter-spacing:.4px;',
            '    text-transform:uppercase;color:#7b839d;margin:6px 0 5px;}',
            '.aa-field label b{color:#d1435b;}',
            '.aa-field input,.aa-field select,.aa-field textarea{width:100%;padding:10px 11px;',
            '    border:1px solid #dfe3f2;border-radius:9px;font-size:14px;font-family:inherit;',
            '    background:#fff;color:#17203a;box-sizing:border-box;}',
            '.aa-field textarea{resize:vertical;}',
            '.aa-check{display:flex;align-items:center;gap:9px;margin:9px 0;',
            '    font-size:13.5px;color:#2a3352;font-weight:600;}',
            '.aa-check input{width:17px;height:17px;accent-color:#3b6ef6;}',
            '.aa-form-foot{display:flex;justify-content:space-between;align-items:center;',
            '    gap:12px;margin-top:20px;padding-top:16px;border-top:1px solid #eef1f9;}',
            '.aa-form-hint{font-size:12px;color:#7b839d;}',

            /* ---- modal ---- */
            '.aa-overlay{display:none;position:fixed;inset:0;z-index:1600;',
            '    background:rgba(10,14,32,.55);align-items:center;justify-content:center;',
            '    padding:16px;}',
            '.aa-overlay.open{display:flex;}',
            '.aa-modal{background:#fff;color:#17203a;border-radius:16px;',
            '    width:min(580px,94vw);max-height:88vh;overflow:auto;padding:22px;',
            '    box-shadow:0 24px 60px rgba(8,12,28,.35);font-family:inherit;}',
            '.aa-modal-head{display:flex;justify-content:space-between;align-items:center;',
            '    margin-bottom:6px;}',
            '.aa-modal-head h3{margin:0;font-size:18px;}',
            '.aa-x{border:none;background:none;font-size:24px;line-height:1;',
            '    cursor:pointer;color:inherit;}',
            '.aa-modal-body label{display:block;font-size:11px;font-weight:700;',
            '    letter-spacing:.4px;text-transform:uppercase;color:#7b839d;margin:14px 0 5px;}',
            '.aa-modal-body label b{color:#d1435b;}',
            '.aa-modal-body input,.aa-modal-body select,.aa-modal-body textarea{',
            '    width:100%;padding:10px 11px;border:1px solid #dfe3f2;border-radius:9px;',
            '    font-size:14px;font-family:inherit;background:#fff;color:#17203a;',
            '    box-sizing:border-box;}',
            '.aa-modal-body textarea{resize:vertical;}',
            '.aa-modal-note{font-size:11.5px;color:#7b839d;margin-top:5px;}',
            '.aa-modal-foot{display:flex;justify-content:flex-end;gap:10px;margin-top:20px;}',
            '.aa-modal-foot button{padding:10px 16px;border-radius:9px;cursor:pointer;',
            '    font-weight:700;font-size:13.5px;font-family:inherit;}',
            '.aa-cancel{background:#fff;border:1px solid #dfe3f2;color:#3a4160;}',
            '.aa-save{background:#3b6ef6;border:none;color:#fff;}',
            '.aa-save:hover{background:#2f5bd8;}',

            /* ---- toasts ---- */
            '.aa-toasts{position:fixed;right:20px;bottom:20px;z-index:2000;',
            '    display:flex;flex-direction:column;gap:9px;max-width:340px;}',
            '.aa-toast{background:#17203a;color:#fff;border-radius:10px;padding:11px 15px;',
            '    font-size:13px;font-weight:600;box-shadow:0 12px 30px rgba(8,12,28,.3);',
            '    opacity:1;transform:translateY(0);transition:opacity .25s,transform .25s;}',
            '.aa-toast.ok{background:#18794e;}',
            '.aa-toast.err{background:#b13549;}',
            '.aa-toast.out{opacity:0;transform:translateY(8px);}',

            /* ---- dark theme ---- */
            'html[data-theme="dark"] .aa-picker,',
            'html[data-theme="dark"] .aa-form-card,',
            'html[data-theme="dark"] .aa-table-wrap,',
            'html[data-theme="dark"] .aa-modal{background:#131a33;border-color:#273049;color:#e8ecff;}',
            'html[data-theme="dark"] .aa-picker-meta b,',
            'html[data-theme="dark"] .aa-form-head h3,',
            'html[data-theme="dark"] .aa-table td,',
            'html[data-theme="dark"] .aa-check{color:#e8ecff;}',
            'html[data-theme="dark"] .aa-picker select,',
            'html[data-theme="dark"] .aa-inline-label select,',
            'html[data-theme="dark"] .aa-field input,',
            'html[data-theme="dark"] .aa-field select,',
            'html[data-theme="dark"] .aa-field textarea,',
            'html[data-theme="dark"] .aa-modal-body input,',
            'html[data-theme="dark"] .aa-modal-body select,',
            'html[data-theme="dark"] .aa-modal-body textarea{',
            '    background:#0d1327;border-color:#273049;color:#e8ecff;}',
            'html[data-theme="dark"] .aa-table th{background:#0d1327;color:#9aa3c2;}',
            'html[data-theme="dark"] .aa-table td{border-color:#212a45;}',
            'html[data-theme="dark"] .aa-table tr:hover td{background:#18203b;}',
            'html[data-theme="dark"] .aa-tab{background:#0d1327;border-color:#273049;color:#c3cae6;}',
            'html[data-theme="dark"] .aa-tab.active{background:#3b6ef6;border-color:#3b6ef6;color:#fff;}',
            'html[data-theme="dark"] .aa-btn.ghost,',
            'html[data-theme="dark"] .aa-cancel{background:#0d1327;border-color:#273049;color:#c3cae6;}',
            'html[data-theme="dark"] .aa-empty{background:#0d1327;border-color:#273049;color:#9aa3c2;}',
            'html[data-theme="dark"] .aa-form-foot{border-color:#212a45;}',
            'html[data-theme="dark"] .aa-chip{background:#1b2a55;color:#9db8ff;}',

            '@media (max-width:700px){',
            '    .aa-form-grid{grid-template-columns:1fr;}',
            '    .aa-picker select{min-width:100%;}',
            '}'
        ].join("\n");

        var style = document.createElement("style");
        style.id = "aaStyles";
        style.textContent = css;
        document.head.appendChild(style);
    }

    /* =========================================================
       TOASTS
       ========================================================= */

    function toast(message, tone) {
        var host = document.getElementById("aaToasts");

        if (!host) {
            host = document.createElement("div");
            host.id = "aaToasts";
            host.className = "aa-toasts";
            document.body.appendChild(host);
        }

        var item = document.createElement("div");
        item.className = "aa-toast " + (tone || "ok");
        item.textContent = message;
        host.appendChild(item);

        window.setTimeout(function () {
            item.classList.add("out");
            window.setTimeout(function () {
                if (item.parentNode) { item.parentNode.removeChild(item); }
            }, 260);
        }, 3400);
    }

    /* =========================================================
       FIELD RENDERING
       ========================================================= */

    var UID = 0;

    function optionHtml(option) {
        if (option && typeof option === "object") {
            return '<option value="' + esc(option.value) + '">' +
                esc(option.label) + "</option>";
        }
        return '<option value="' + esc(option) + '">' + esc(option) + "</option>";
    }

    function optionsHtml(options, includeBlank) {
        options = options || [];

        var hasBlank = options.some(function (option) {
            return (option && typeof option === "object" ? option.value : option) === "";
        });

        var html = includeBlank && !hasBlank
            ? '<option value="">— none —</option>'
            : "";

        return html + options.map(optionHtml).join("");
    }

    function fieldHtml(field, uid) {
        var id = "aa" + uid + "_" + field.name;
        var attr = 'id="' + id + '" data-aa-field="' + field.name + '"';
        var required = field.required ? ' data-aa-required="1"' : "";
        var star = field.required ? " <b>*</b>" : "";
        var placeholder = field.placeholder
            ? ' placeholder="' + esc(field.placeholder) + '"'
            : "";
        var input;

        switch (field.type) {
            case "textarea":
                input = '<textarea ' + attr + ' rows="3"' + placeholder + "></textarea>";
                break;

            case "select":
                input = "<select " + attr + ">" +
                    optionsHtml(field.options, !field.required) +
                    "</select>";
                break;

            case "users":
            case "courses":
            case "placements":
                input = "<select " + attr + ' data-aa-remote="' + field.type + '">' +
                    '<option value="">Loading…</option></select>';
                break;

            case "file":
                input = '<input type="file" ' + attr + ">";
                break;

            case "checkbox":
                return '<label class="aa-check" for="' + id + '">' +
                    '<input type="checkbox" ' + attr + ">" +
                    esc(field.label) + "</label>";

            case "date":
            case "time":
            case "number":
            case "email":
            case "password":
                input = '<input type="' + field.type + '" ' + attr + required +
                    placeholder + ">";
                break;

            default:
                input = '<input type="text" ' + attr + required + placeholder + ">";
        }

        return '<label for="' + id + '">' + esc(field.label) + star + "</label>" + input;
    }

    function fillRemoteSelect(select) {
        var kind = select.getAttribute("data-aa-remote");

        if (!kind) { return Promise.resolve(); }
        if (select.getAttribute("data-aa-ready") === "1") { return Promise.resolve(); }

        var loader = kind === "courses" ? loadCourses
            : kind === "placements" ? loadPlacements
            : loadUsers;

        return loader().then(function (rows) {
            var options = rows.map(function (row) {
                if (kind === "courses") {
                    return {
                        value: row.id,
                        label: (row.course_code ? row.course_code + " — " : "") +
                            (row.course_name || ("Course #" + row.id))
                    };
                }
                if (kind === "placements") {
                    return {
                        value: row.id,
                        label: (row.company_name || ("Placement #" + row.id)) +
                            (row.job_role ? " — " + row.job_role : "")
                    };
                }
                return {
                    value: row.id,
                    label: (row.name || row.email || ("User #" + row.id)) +
                        (row.student_id ? " (" + row.student_id + ")" : "")
                };
            });

            select.innerHTML = '<option value="">— none —</option>' +
                options.map(optionHtml).join("");
            select.setAttribute("data-aa-ready", "1");
        });
    }

    /* =========================================================
       RECORD MANAGER
       ========================================================= */

    function resolveElement(target) {
        if (!target) { return null; }
        if (typeof target === "string") { return document.querySelector(target); }
        return target;
    }

    function createManager(container, key, options) {
        options = options || {};

        var ds = DATASETS[key];
        var host = resolveElement(container);

        if (!ds || !host) { return null; }

        injectStyles();

        var uid = ++UID;
        var state = {
            studentId: options.studentId === undefined || options.studentId === null
                ? "" : String(options.studentId),
            rows: [],
            editing: null,
            overlay: null,
            loading: false
        };

        host.innerHTML =
            '<div class="aa-manager">' +
                '<div class="aa-toolbar">' +
                    '<div class="aa-toolbar-left">' +
                        (state.studentId
                            ? '<span class="aa-chip" data-aa-who></span>'
                            : '<label class="aa-inline-label">Student ' +
                                '<select data-aa-students>' +
                                '<option value="">All students</option>' +
                                "</select></label>") +
                        '<span class="aa-count" data-aa-count></span>' +
                    "</div>" +
                    '<div class="aa-toolbar-right">' +
                        '<button type="button" class="aa-btn ghost" data-aa-refresh>' +
                            "&#8635; Refresh</button>" +
                        '<button type="button" class="aa-btn primary" data-aa-add>' +
                            "+ Add " + esc(ds.singular) + "</button>" +
                    "</div>" +
                "</div>" +
                '<div data-aa-tablehost>' +
                    '<div class="aa-loading">Loading ' + esc(ds.label.toLowerCase()) + "…</div>" +
                "</div>" +
            "</div>";

        var manager = { key: key, element: host, dataset: ds, state: state };

        var studentSelect = host.querySelector("[data-aa-students]");
        var who = host.querySelector("[data-aa-who]");

        if (studentSelect) {
            loadUsers().then(function (rows) {
                studentSelect.innerHTML = '<option value="">All students</option>' +
                    rows.map(function (row) {
                        return '<option value="' + esc(row.id) + '">' +
                            esc((row.name || row.email || ("User #" + row.id)) +
                                (row.student_id ? " · " + row.student_id : "")) +
                            "</option>";
                    }).join("");
                studentSelect.value = state.studentId;
            });
        }

        if (who) {
            who.textContent = options.studentName || "Selected student";
        }

        function refreshWho() {
            if (!who) { return; }
            var row = (USERS_CACHE || []).filter(function (u) {
                return String(u.id) === String(state.studentId);
            })[0];
            who.textContent = row
                ? (row.name || row.email || ("Student #" + row.id))
                : (options.studentName || "Selected student");
        }

        function setCount(n) {
            var el = host.querySelector("[data-aa-count]");
            if (el) {
                el.textContent = n === 0 ? "No records"
                    : n + (n === 1 ? " record" : " records");
            }
        }

        function renderTable() {
            var tableHost = host.querySelector("[data-aa-tablehost]");

            if (!state.rows.length) {
                tableHost.innerHTML =
                    '<div class="aa-empty"><b>No ' + esc(ds.label.toLowerCase()) +
                    " yet</b>" + (state.studentId
                        ? "Add the first record for this student."
                        : "Choose a student or add the first record.") +
                    "</div>";
                setCount(0);
                return;
            }

            var showStudent = !state.studentId;

            var head = "<tr>";
            if (showStudent) { head += "<th>Student</th>"; }
            ds.columns.forEach(function (column) {
                head += "<th>" + esc(column.label) + "</th>";
            });
            head += '<th style="text-align:right">Actions</th></tr>';

            var body = state.rows.map(function (row) {
                var cells = "";

                if (showStudent) {
                    cells += "<td>" + esc(row.student_name || row.student_email ||
                        ("User #" + row.user_id)) + "</td>";
                }

                ds.columns.forEach(function (column) {
                    var value = column.value ? column.value(row) : "";
                    if (column.badge) {
                        cells += '<td><span class="aa-badge ' +
                            statusTone(value) + '">' + esc(value) + "</span></td>";
                    } else {
                        cells += "<td>" + esc(value) + "</td>";
                    }
                });

                cells += '<td class="aa-actions">' +
                    '<button type="button" class="aa-btn ghost sm" ' +
                        'data-aa-edit="' + esc(row.id) + '">Edit</button>' +
                    '<button type="button" class="aa-btn danger sm" ' +
                        'data-aa-delete="' + esc(row.id) + '">Delete</button>' +
                    "</td>";

                return "<tr>" + cells + "</tr>";
            }).join("");

            tableHost.innerHTML =
                '<div class="aa-table-wrap"><table class="aa-table">' +
                    "<thead>" + head + "</thead>" +
                    "<tbody>" + body + "</tbody>" +
                "</table></div>";

            setCount(state.rows.length);
        }

        function load() {
            if (ds.requiresStudent && !state.studentId) {
                state.rows = [];
                renderTable();
                return Promise.resolve();
            }

            state.loading = true;
            var tableHost = host.querySelector("[data-aa-tablehost]");
            tableHost.innerHTML = '<div class="aa-loading">Loading ' +
                esc(ds.label.toLowerCase()) + "…</div>";

            return api(ds.list(state.studentId)).then(function (res) {
                if (!res.ok) {
                    tableHost.innerHTML = '<div class="aa-empty"><b>Could not load ' +
                        esc(ds.label.toLowerCase()) + "</b>" +
                        esc(apiMessage(res)) + "</div>";
                    return;
                }

                state.rows = listData(res);
                refreshWho();
                renderTable();
            }).catch(function () {
                tableHost.innerHTML = '<div class="aa-empty"><b>Backend unreachable</b>' +
                    "Could not load " + esc(ds.label.toLowerCase()) + ".</div>";
            }).then(function () {
                state.loading = false;
            });
        }

        /* ---- modal ---- */

        function modalFields() {
            var fields = ds.fields.filter(function (field) {
                /* The documents endpoint has no file replacement on update. */
                if (field.createOnly && state.editing) { return false; }
                return true;
            });

            return [USER_FIELD].concat(fields);
        }

        function buildModal() {
            if (state.overlay) { return; }

            var overlay = document.createElement("div");
            overlay.className = "aa-overlay";
            overlay.innerHTML =
                '<div class="aa-modal" role="dialog" aria-modal="true">' +
                    '<div class="aa-modal-head">' +
                        '<h3 data-aa-title></h3>' +
                        '<button type="button" class="aa-x" data-aa-close ' +
                            'aria-label="Close">&times;</button>' +
                    "</div>" +
                    '<div class="aa-modal-body" data-aa-modalbody></div>' +
                    '<div class="aa-modal-foot">' +
                        '<button type="button" class="aa-cancel" data-aa-close>Cancel</button>' +
                        '<button type="button" class="aa-save" data-aa-save>Save</button>' +
                    "</div>" +
                "</div>";

            document.body.appendChild(overlay);

            overlay.addEventListener("click", function (event) {
                if (event.target === overlay) { closeForm(); }
            });

            Array.prototype.forEach.call(
                overlay.querySelectorAll("[data-aa-close]"),
                function (button) {
                    button.addEventListener("click", closeForm);
                }
            );

            overlay.querySelector("[data-aa-save]").addEventListener("click", saveForm);

            state.overlay = overlay;
        }

        function closeForm() {
            if (state.overlay) { state.overlay.classList.remove("open"); }
            state.editing = null;
        }

        function openForm(row) {
            buildModal();

            state.editing = row || null;

            var creating = !row;
            var fields = modalFields();
            var body = state.overlay.querySelector("[data-aa-modalbody]");

            body.innerHTML = fields.map(function (field) {
                return fieldHtml(field, uid);
            }).join("");

            state.overlay.querySelector("[data-aa-title]").textContent =
                (creating ? "Add " : "Edit ") + ds.singular;

            var defaults = typeof ds.defaults === "function"
                ? ds.defaults() : (ds.defaults || {});
            var values = {};

            if (!creating) {
                fields.forEach(function (field) {
                    values[field.name] = row[field.name];
                });
            } else {
                Object.keys(defaults).forEach(function (name) {
                    values[name] = defaults[name];
                });
                values.user_id = state.studentId;
            }

            var remoteJobs = [];

            Array.prototype.forEach.call(
                body.querySelectorAll("[data-aa-field]"),
                function (input) {
                    var name = input.getAttribute("data-aa-field");
                    var field = fields.filter(function (f) { return f.name === name; })[0];
                    var value = values[name];

                    if (input.type === "checkbox") {
                        input.checked = truthy(value);
                        return;
                    }

                    if (field && field.type === "date") {
                        input.value = isoDate(value);
                    } else if (field && field.type === "time") {
                        input.value = isoTime(value);
                    } else if (field && field.type === "file") {
                        input.value = "";
                    } else {
                        input.value = value === undefined || value === null
                            ? "" : String(value);
                    }

                    if (input.getAttribute("data-aa-remote")) {
                        remoteJobs.push({
                            input: input,
                            value: value
                        });
                    }
                }
            );

            remoteJobs.forEach(function (job) {
                fillRemoteSelect(job.input).then(function () {
                    if (job.value !== undefined && job.value !== null &&
                        job.value !== "") {
                        job.input.value = String(job.value);
                    }
                });
            });

            state.overlay.classList.add("open");

            var first = body.querySelector("[data-aa-field]:not([type=file])");
            if (first) { first.focus(); }
        }

        function collectValues(body) {
            var values = {};

            Array.prototype.forEach.call(
                body.querySelectorAll("[data-aa-field]"),
                function (input) {
                    var name = input.getAttribute("data-aa-field");

                    if (input.type === "checkbox") {
                        values[name] = input.checked;
                    } else if (input.type === "file") {
                        values[name] = input.files && input.files[0]
                            ? input.files[0] : null;
                    } else {
                        values[name] = str(input.value);
                    }
                }
            );

            return values;
        }

        function saveForm() {
            if (!state.overlay) { return; }

            var body = state.overlay.querySelector("[data-aa-modalbody]");
            var fields = modalFields();
            var values = collectValues(body);

            var missing = null;

            fields.forEach(function (field) {
                if (!field.required) { return; }
                var value = values[field.name];
                if (value instanceof File) { return; }
                if (!str(value)) { missing = missing || field.label; }
            });

            if (missing) {
                toast(missing + " is required", "err");
                return;
            }

            var payload = ds.toPayload ? ds.toPayload(values) : values;
            var button = state.overlay.querySelector("[data-aa-save]");
            var editing = state.editing;

            button.disabled = true;
            button.textContent = "Saving…";

            var request;

            if (editing) {
                request = api(ds.api + "/" + encodeURIComponent(editing.id), {
                    method: "PUT",
                    body: payload
                });
            } else if (ds.upload && values.file instanceof File) {
                var form = new FormData();
                Object.keys(payload).forEach(function (name) {
                    if (payload[name] !== null && payload[name] !== undefined) {
                        form.append(name, payload[name]);
                    }
                });
                form.append("file", values.file);

                request = api(ds.api, { method: "POST", form: form });
            } else {
                request = api(ds.api, { method: "POST", body: payload });
            }

            request.then(function (res) {
                button.disabled = false;
                button.textContent = "Save";

                if (!succeeded(res)) {
                    toast(apiMessage(res), "err");
                    return;
                }

                closeForm();
                toast((res.data && res.data.message) ||
                    (editing ? "Record updated" : "Record added"), "ok");
                load();
            }).catch(function () {
                button.disabled = false;
                button.textContent = "Save";
                toast("Cannot reach the CampusConnect backend", "err");
            });
        }

        function removeRow(row) {
            if (!window.confirm('Delete this ' + ds.singular + "?\n" +
                "This cannot be undone.")) {
                return;
            }

            api(ds.api + "/" + encodeURIComponent(row.id), { method: "DELETE" })
                .then(function (res) {
                    if (!succeeded(res)) {
                        toast(apiMessage(res), "err");
                        return;
                    }
                    toast("Deleted", "ok");
                    load();
                })
                .catch(function () {
                    toast("Cannot reach the CampusConnect backend", "err");
                });
        }

        function findRow(id) {
            var wanted = String(id);
            for (var i = 0; i < state.rows.length; i++) {
                if (String(state.rows[i].id) === wanted) { return state.rows[i]; }
            }
            return null;
        }

        /* ---- events ---- */

        host.querySelector("[data-aa-add]").addEventListener("click", function () {
            if (!state.studentId && !(USERS_CACHE && USERS_CACHE.length)) {
                toast("Select a student first", "err");
                return;
            }
            openForm(null);
        });

        host.querySelector("[data-aa-refresh]").addEventListener("click", load);

        if (studentSelect) {
            studentSelect.addEventListener("change", function () {
                state.studentId = studentSelect.value;
                load();
            });
        }

        host.querySelector("[data-aa-tablehost]").addEventListener("click", function (event) {
            var target = event.target;

            if (!target || !target.getAttribute) { return; }

            var editId = target.getAttribute("data-aa-edit");
            if (editId) {
                var row = findRow(editId);
                if (row) { openForm(row); }
                return;
            }

            var deleteId = target.getAttribute("data-aa-delete");
            if (deleteId) {
                var doomed = findRow(deleteId);
                if (doomed) { removeRow(doomed); }
            }
        });

        manager.reload = load;
        manager.refreshWho = refreshWho;
        manager.setStudent = function (studentId) {
            state.studentId = studentId === undefined || studentId === null
                ? "" : String(studentId);
            if (studentSelect) { studentSelect.value = state.studentId; }
            refreshWho();
            return load();
        };
        manager.destroy = function () {
            if (state.overlay && state.overlay.parentNode) {
                state.overlay.parentNode.removeChild(state.overlay);
            }
            state.overlay = null;
            host.innerHTML = "";
        };

        load();

        return manager;
    }

    /* =========================================================
       PROFILE & SETTINGS FORMS
       ========================================================= */

    var PROFILE_FIELDS = [
        { name: "name", label: "Full name", type: "text", required: true },
        { name: "email", label: "Email", type: "email", required: true },
        { name: "student_id", label: "Student ID", type: "text" },
        { name: "course", label: "Course", type: "select", options: COURSE_OPTIONS },
        { name: "semester", label: "Semester", type: "select", options: SEMESTER_OPTIONS },
        { name: "phone", label: "Phone", type: "text" },
        { name: "profile_image", label: "Profile image URL", type: "text" },
        { name: "role", label: "Role", type: "select", options: ROLES },
        {
            name: "password",
            label: "New password (optional)",
            type: "password",
            placeholder: "Leave blank to keep the current password"
        }
    ];

    var SETTINGS_FIELDS = [
        { name: "notifications_enabled", label: "In-app notifications", type: "checkbox" },
        { name: "email_notifications", label: "Email notifications", type: "checkbox" },
        { name: "dark_mode", label: "Prefer dark mode", type: "checkbox" },
        {
            name: "language",
            label: "Language",
            type: "select",
            options: SETTINGS_LANGUAGES
        }
    ];

    function formGridHtml(fields, uid) {
        return '<div class="aa-form-grid">' +
            fields.map(function (field) {
                var wrapClass = (field.type === "textarea" || field.type === "checkbox")
                    ? "aa-field full" : "aa-field";
                return '<div class="' + wrapClass + '">' +
                    fieldHtml(field, uid) + "</div>";
            }).join("") +
            "</div>";
    }

    function readForm(wrap) {
        var values = {};

        Array.prototype.forEach.call(
            wrap.querySelectorAll("[data-aa-field]"),
            function (input) {
                var name = input.getAttribute("data-aa-field");
                values[name] = input.type === "checkbox"
                    ? input.checked : str(input.value);
            }
        );

        return values;
    }

    function setFormValues(wrap, values) {
        Array.prototype.forEach.call(
            wrap.querySelectorAll("[data-aa-field]"),
            function (input) {
                var name = input.getAttribute("data-aa-field");
                var value = values[name];

                if (input.type === "checkbox") {
                    input.checked = truthy(value);
                } else {
                    input.value = value === undefined || value === null
                        ? "" : String(value);
                }
            }
        );
    }

    function renderProfile(host, studentId, context) {
        var uid = ++UID;

        host.innerHTML =
            '<div class="aa-form-card">' +
                '<div class="aa-form-head">' +
                    "<div><h3>Student profile</h3>" +
                    "<p>Edit the account details for this student.</p></div>" +
                "</div>" +
                '<div class="aa-loading">Loading profile…</div>' +
            "</div>";

        api("/api/students/" + encodeURIComponent(studentId)).then(function (res) {
            if (!succeeded(res)) {
                host.innerHTML = '<div class="aa-empty"><b>Could not load profile</b>' +
                    esc(apiMessage(res)) + "</div>";
                return;
            }

            var student = (res.data && res.data.data) || {};

            host.innerHTML =
                '<div class="aa-form-card">' +
                    '<div class="aa-form-head">' +
                        "<div><h3>Student profile</h3>" +
                        "<p>Edit the account details for this student.</p></div>" +
                    "</div>" +
                    formGridHtml(PROFILE_FIELDS, uid) +
                    '<div class="aa-form-foot">' +
                        '<span class="aa-form-hint">Changes are saved to the ' +
                            "student account immediately.</span>" +
                        '<button type="button" class="aa-btn primary" data-aa-save-profile>' +
                            "Save profile</button>" +
                    "</div>" +
                "</div>";

            var card = host.querySelector(".aa-form-card");

            setFormValues(card, {
                name: student.name,
                email: student.email,
                student_id: student.student_id,
                course: student.course || "",
                semester: student.semester === null || student.semester === undefined
                    ? "" : String(student.semester),
                phone: student.phone,
                profile_image: student.profile_image,
                role: student.role || "student"
            });

            card.querySelector("[data-aa-save-profile]")
                .addEventListener("click", function () {
                    var values = readForm(card);
                    var button = card.querySelector("[data-aa-save-profile]");

                    if (!values.name) { toast("Full name is required", "err"); return; }
                    if (!values.email) { toast("Email is required", "err"); return; }

                    var payload = {
                        name: values.name,
                        email: values.email,
                        student_id: values.student_id,
                        course: values.course,
                        semester: values.semester,
                        phone: values.phone,
                        profile_image: values.profile_image,
                        role: values.role
                    };

                    if (values.password) {
                        if (values.password.length < 6) {
                            toast("Password must be at least 6 characters", "err");
                            return;
                        }
                        payload.password = values.password;
                    }

                    button.disabled = true;
                    button.textContent = "Saving…";

                    api("/api/students/" + encodeURIComponent(studentId), {
                        method: "PUT",
                        body: payload
                    }).then(function (saveRes) {
                        button.disabled = false;
                        button.textContent = "Save profile";

                        if (!succeeded(saveRes)) {
                            toast(apiMessage(saveRes), "err");
                            return;
                        }

                        USERS_CACHE = null;
                        USERS_PROMISE = null;
                        toast("Profile updated", "ok");

                        if (context && context.refreshPicker) {
                            context.refreshPicker();
                        }
                    }).catch(function () {
                        button.disabled = false;
                        button.textContent = "Save profile";
                        toast("Cannot reach the CampusConnect backend", "err");
                    });
                });
        }).catch(function () {
            host.innerHTML = '<div class="aa-empty"><b>Backend unreachable</b>' +
                "Could not load the profile.</div>";
        });
    }

    function renderSettings(host, studentId) {
        var uid = ++UID;

        host.innerHTML =
            '<div class="aa-form-card">' +
                '<div class="aa-form-head">' +
                    "<div><h3>Notification settings</h3>" +
                    "<p>These are the student's saved preferences.</p></div>" +
                "</div>" +
                '<div class="aa-loading">Loading settings…</div>' +
            "</div>";

        api("/api/settings?user_id=" + encodeURIComponent(studentId))
            .then(function (res) {
                var settings = (res.data && res.data.data) || {};

                host.innerHTML =
                    '<div class="aa-form-card">' +
                        '<div class="aa-form-head">' +
                            "<div><h3>Notification settings</h3>" +
                            "<p>These are the student's saved preferences.</p></div>" +
                        "</div>" +
                        formGridHtml(SETTINGS_FIELDS, uid) +
                        '<div class="aa-form-foot">' +
                            '<span class="aa-form-hint">Dark mode here is the saved ' +
                                "preference, not the live console theme.</span>" +
                            '<button type="button" class="aa-btn primary" ' +
                                "data-aa-save-settings>Save settings</button>" +
                        "</div>" +
                    "</div>";

                var card = host.querySelector(".aa-form-card");

                setFormValues(card, {
                    notifications_enabled: settings.notifications_enabled,
                    email_notifications: settings.email_notifications,
                    dark_mode: settings.dark_mode,
                    language: settings.language || "English"
                });

                card.querySelector("[data-aa-save-settings]")
                    .addEventListener("click", function () {
                        var values = readForm(card);
                        var button = card.querySelector("[data-aa-save-settings]");

                        button.disabled = true;
                        button.textContent = "Saving…";

                        api("/api/settings?user_id=" + encodeURIComponent(studentId), {
                            method: "PUT",
                            body: {
                                user_id: Number(studentId),
                                notifications_enabled: values.notifications_enabled ? 1 : 0,
                                email_notifications: values.email_notifications ? 1 : 0,
                                dark_mode: values.dark_mode ? 1 : 0,
                                language: values.language
                            }
                        }).then(function (saveRes) {
                            button.disabled = false;
                            button.textContent = "Save settings";

                            if (!succeeded(saveRes)) {
                                toast(apiMessage(saveRes), "err");
                                return;
                            }

                            toast("Settings updated", "ok");
                        }).catch(function () {
                            button.disabled = false;
                            button.textContent = "Save settings";
                            toast("Cannot reach the CampusConnect backend", "err");
                        });
                    });
            }).catch(function () {
                host.innerHTML = '<div class="aa-empty"><b>Backend unreachable</b>' +
                    "Could not load settings.</div>";
            });
    }

    /* =========================================================
       ADMIN CONSOLE
       ========================================================= */

    var CONSOLE_TABS = [
        { key: "profile", label: "Profile" },
        { key: "attendance", label: "Attendance" },
        { key: "assignments", label: "Assignments" },
        { key: "exams", label: "Exams" },
        { key: "results", label: "Results" },
        { key: "timetable", label: "Timetable" },
        { key: "notifications", label: "Notifications" },
        { key: "applications", label: "Applications" },
        { key: "complaints", label: "Complaints" },
        { key: "feedback", label: "Feedback" },
        { key: "documents", label: "Documents" },
        { key: "settings", label: "Settings" }
    ];

    function initConsole(target) {
        var root = resolveElement(target) ||
            document.getElementById("activityPanel");

        if (!root) { return null; }

        injectStyles();

        if (root.__aaConsole) {
            root.__aaConsole.refresh();
            return root.__aaConsole;
        }

        root.innerHTML =
            '<div class="aa-console">' +
                '<div class="aa-picker">' +
                    '<div class="aa-picker-field">' +
                        '<label for="aaStudentPicker">Student</label>' +
                        '<select id="aaStudentPicker" data-aa-picker>' +
                            "<option value=\"\">Loading students…</option>" +
                        "</select>" +
                    "</div>" +
                    '<div class="aa-picker-meta" data-aa-meta>Loading…</div>' +
                    '<button type="button" class="aa-btn ghost" ' +
                        'data-aa-picker-refresh>&#8635; Refresh</button>' +
                "</div>" +
                '<div class="aa-tabs" data-aa-tabs>' +
                    CONSOLE_TABS.map(function (tab, index) {
                        return '<button type="button" class="aa-tab' +
                            (index === 0 ? " active" : "") + '" data-aa-tab="' +
                            esc(tab.key) + '">' + esc(tab.label) + "</button>";
                    }).join("") +
                "</div>" +
                '<div data-aa-tabbody>' +
                    '<div class="aa-loading">Loading students…</div>' +
                "</div>" +
            "</div>";

        var state = {
            root: root,
            studentId: "",
            tab: "profile",
            students: [],
            manager: null
        };

        var picker = root.querySelector("[data-aa-picker]");
        var meta = root.querySelector("[data-aa-meta]");
        var tabBody = root.querySelector("[data-aa-tabbody]");
        var tabs = root.querySelector("[data-aa-tabs]");

        function currentStudent() {
            var wanted = String(state.studentId);
            var found = null;

            state.students.forEach(function (student) {
                if (String(student.id) === wanted) { found = student; }
            });

            return found;
        }

        function updateMeta() {
            var student = currentStudent();
            if (!student) {
                meta.innerHTML = "<b>No student selected</b>" +
                    "Pick a student to manage their activity.";
                return;
            }

            var bits = [];
            if (student.student_id) { bits.push(student.student_id); }
            if (student.course) { bits.push(student.course); }
            if (student.semester) { bits.push("Semester " + student.semester); }

            meta.innerHTML = "<b>" + esc(student.name || student.email ||
                ("Student #" + student.id)) + "</b>" +
                esc(bits.join(" · ") || student.email || "");
        }

        function destroyManager() {
            if (state.manager) {
                state.manager.destroy();
                state.manager = null;
            }
        }

        function renderTab() {
            destroyManager();
            updateMeta();

            var student = currentStudent();

            if (!student) {
                tabBody.innerHTML = '<div class="aa-empty"><b>Select a student</b>' +
                    "Choose a student above to view and edit their activity.</div>";
                return;
            }

            state.studentId = String(student.id);

            if (state.tab === "profile") {
                renderProfile(tabBody, state.studentId, {
                    refreshPicker: loadPicker
                });
                return;
            }

            if (state.tab === "settings") {
                renderSettings(tabBody, state.studentId);
                return;
            }

            state.manager = createManager(tabBody, state.tab, {
                studentId: state.studentId,
                studentName: student.name || student.email
            });
        }

        function setActiveTab() {
            Array.prototype.forEach.call(
                tabs.querySelectorAll("[data-aa-tab]"),
                function (button) {
                    button.classList.toggle(
                        "active",
                        button.getAttribute("data-aa-tab") === state.tab
                    );
                }
            );
        }

        function loadPicker(force) {
            return loadUsers(force).then(function (students) {
                state.students = students;

                if (!students.length) {
                    picker.innerHTML = '<option value="">No students found</option>';
                    state.studentId = "";
                    renderTab();
                    return;
                }

                var stillThere = students.some(function (student) {
                    return String(student.id) === String(state.studentId);
                });

                if (!stillThere) { state.studentId = String(students[0].id); }

                picker.innerHTML = students.map(function (student) {
                    return '<option value="' + esc(student.id) + '">' +
                        esc((student.name || student.email || ("Student #" + student.id)) +
                            (student.student_id ? " · " + student.student_id : "")) +
                        "</option>";
                }).join("");

                picker.value = state.studentId;
                renderTab();
            });
        }

        picker.addEventListener("change", function () {
            state.studentId = picker.value;
            renderTab();
        });

        tabs.addEventListener("click", function (event) {
            var target = event.target;

            if (!target || !target.getAttribute) { return; }

            var key = target.getAttribute("data-aa-tab");
            if (!key) { return; }

            state.tab = key;
            setActiveTab();
            renderTab();
        });

        root.querySelector("[data-aa-picker-refresh]")
            .addEventListener("click", function () {
                resetCaches();
                loadPicker(true);
            });

        state.refresh = function () {
            /* Keep the chosen student when the console is opened again. */
            if (!USERS_CACHE) {
                loadPicker(true);
                return;
            }
            loadPicker(false);
        };

        state.loadPicker = loadPicker;

        root.__aaConsole = state;

        loadPicker(false);

        return state;
    }

    /* =========================================================
       AUTO-MOUNT ON CONTENT PAGES
       ========================================================= */

    var AUTO_MOUNTS = [
        { section: "adminAttendanceSection", host: "adminAttendanceManager", key: "attendance" },
        { section: "adminDocumentsSection", host: "adminDocumentsManager", key: "documents" },
        { section: "adminApplicationsSection", host: "adminApplicationsManager", key: "applications" }
    ];

    function autoMount() {
        if (!window.CC || !CC.isAdmin || !CC.isAdmin()) { return; }

        AUTO_MOUNTS.forEach(function (mount) {
            var section = document.getElementById(mount.section);
            var host = document.getElementById(mount.host);

            if (!section || !host) { return; }

            section.hidden = false;

            if (!host.getAttribute("data-aa-mounted")) {
                host.setAttribute("data-aa-mounted", "1");
                createManager(host, mount.key);
            }
        });
    }

    function boot() {
        try {
            autoMount();
        } catch (error) {
            console.warn("[admin-activity] not applied:", error);
        }
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", boot);
    } else {
        boot();
    }

    window.CCAdminActivity = {
        init: initConsole,
        createManager: createManager,
        datasets: Object.keys(DATASETS),
        reload: function () {
            resetCaches();
            return loadUsers(true);
        }
    };
})();
