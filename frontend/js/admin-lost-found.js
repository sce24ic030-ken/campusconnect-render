/* =========================================================
   admin-lost-found.js — Lost & Found manager for the admin
   console.

   Load AFTER js/cc-session.js. The console's #lost-found view
   lists every student report and lets an administrator edit or
   delete it. All reads and writes go through /api/lost-found.
   ========================================================= */
(function () {
    "use strict";

    var CC = window.CC;
    if (!CC) { return; }

    function $(id) { return document.getElementById(id); }

    function esc(value) { return CC.escapeHtml(value); }

    function text(value, fallback) {
        var v = String(value === null || value === undefined ? "" : value).trim();
        return v || (fallback || "—");
    }

    function truncate(value, length) {
        var v = String(value === null || value === undefined ? "" : value).trim();
        if (v.length <= length) { return v || "—"; }
        return v.slice(0, length - 1) + "…";
    }

    /* MySQL dates arrive as "2026-11-04", "2026-11-04T00:00:00" or an
       RFC string depending on the driver. Only the date part matters. */
    function isoDate(value) {
        if (!value) { return ""; }
        var match = String(value).match(/(\d{4}-\d{2}-\d{2})/);
        if (match) { return match[1]; }
        var parsed = new Date(String(value));
        if (isNaN(parsed.getTime())) { return ""; }
        var month = String(parsed.getMonth() + 1);
        var day = String(parsed.getDate());
        if (month.length < 2) { month = "0" + month; }
        if (day.length < 2) { day = "0" + day; }
        return parsed.getFullYear() + "-" + month + "-" + day;
    }

    var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    function prettyDate(value) {
        var iso = isoDate(value);
        if (!iso) { return "—"; }
        var parts = iso.split("-");
        return Number(parts[2]) + " " + (MONTHS[Number(parts[1]) - 1] || parts[1]) +
            " " + parts[0];
    }

    function toast(message, kind) {
        var box = $("adminToasts");
        if (!box) { return; }

        var el = document.createElement("div");
        el.className = "admin-toast" + (kind ? " " + kind : "");
        el.textContent = message;
        box.appendChild(el);

        setTimeout(function () { el.style.opacity = "0"; }, 2600);
        setTimeout(function () {
            if (el.parentNode) { el.parentNode.removeChild(el); }
        }, 3050);
    }

    function apiMessage(res) {
        var data = res && res.data;
        return (data && (data.message || data.error)) || "Request failed";
    }

    /* =========================================================
       STATE
       ========================================================= */

    var rows = [];
    var loaded = false;
    var editing = null;

    function filteredRows() {
        var search = $("lostFoundSearch")
            ? $("lostFoundSearch").value.trim().toLowerCase() : "";
        var type = $("lostFoundType") ? $("lostFoundType").value : "";
        var status = $("lostFoundStatus") ? $("lostFoundStatus").value : "";

        return rows.filter(function (row) {
            if (type && String(row.item_type || "") !== type) { return false; }
            if (status && String(row.status || "") !== status) { return false; }
            if (!search) { return true; }

            var haystack = [
                row.item_name, row.location, row.reporter_name,
                row.contact, row.description, row.item_type, row.status
            ].map(function (value) {
                return String(value === null || value === undefined ? "" : value);
            }).join(" ").toLowerCase();

            return haystack.indexOf(search) !== -1;
        });
    }

    function typeBadge(value) {
        var kind = String(value || "Lost");
        var tone = kind.toLowerCase() === "found" ? "found" : "lost";
        return '<span class="admin-badge ' + tone + '">' + esc(kind) + "</span>";
    }

    function statusBadge(value) {
        var status = String(value || "Open");
        return '<span class="admin-badge ' + esc(status.toLowerCase()) + '">' +
            esc(status) + "</span>";
    }

    function render() {
        var body = $("lostFoundBody");
        if (!body) { return; }

        var visible = filteredRows();
        var count = $("lostFoundCount");

        if (count) {
            count.textContent = visible.length + " of " + rows.length +
                " reported items";
        }

        if (!visible.length) {
            body.innerHTML = '<tr><td colspan="9" class="admin-empty">' +
                (rows.length
                    ? "No reported items match your filters."
                    : "No Lost &amp; Found reports yet.") +
                "</td></tr>";
            return;
        }

        body.innerHTML = visible.map(function (row) {
            return "<tr>" +
                "<td><strong>" + esc(text(row.item_name)) + "</strong></td>" +
                "<td>" + typeBadge(row.item_type) + "</td>" +
                "<td>" + statusBadge(row.status) + "</td>" +
                "<td>" + esc(text(row.reporter_name, "Unknown")) + "</td>" +
                "<td>" + esc(text(row.location)) + "</td>" +
                "<td>" + esc(prettyDate(row.item_date)) + "</td>" +
                "<td>" + esc(text(row.contact)) + "</td>" +
                '<td title="' + esc(text(row.description)) + '">' +
                    esc(truncate(row.description, 46)) + "</td>" +
                '<td class="admin-actions">' +
                    '<button class="admin-btn ghost sm" type="button" ' +
                        'data-lf-edit="' + esc(row.id) + '">Edit</button> ' +
                    '<button class="admin-btn ghost sm danger" type="button" ' +
                        'data-lf-delete="' + esc(row.id) + '">Delete</button>' +
                "</td>" +
            "</tr>";
        }).join("");
    }

    function load(force) {
        var body = $("lostFoundBody");
        if (!body) { return Promise.resolve(); }

        if (loaded && !force) {
            render();
            return Promise.resolve();
        }

        body.innerHTML = '<tr><td colspan="9" class="admin-empty">' +
            "Loading reported items...</td></tr>";

        return CC.api("/api/lost-found").then(function (res) {
            if (!res.ok || !res.data || res.data.success === false) {
                loaded = false;
                body.innerHTML = '<tr><td colspan="9" class="admin-empty">' +
                    "Could not load reported items: " + esc(apiMessage(res)) +
                    "</td></tr>";
                toast("Could not load Lost & Found", "err");
                return;
            }

            rows = Array.isArray(res.data.data) ? res.data.data : [];
            loaded = true;
            render();
        }).catch(function () {
            loaded = false;
            body.innerHTML = '<tr><td colspan="9" class="admin-empty">' +
                "Cannot reach the CampusConnect backend.</td></tr>";
            toast("Cannot reach the CampusConnect backend", "err");
        });
    }

    /* =========================================================
       EDIT MODAL
       ========================================================= */

    function findRow(id) {
        var wanted = String(id);
        for (var i = 0; i < rows.length; i++) {
            if (String(rows[i].id) === wanted) { return rows[i]; }
        }
        return null;
    }

    function openForm(row) {
        editing = row || null;

        $("lfName").value = row ? text(row.item_name, "") : "";
        $("lfType").value = row && row.item_type === "Found" ? "Found" : "Lost";
        $("lfStatus").value = row && row.status ? String(row.status) : "Open";
        $("lfDate").value = row ? isoDate(row.item_date) : "";
        $("lfContact").value = row ? text(row.contact, "") : "";
        $("lfLocation").value = row ? text(row.location, "") : "";
        $("lfDescription").value = row ? text(row.description, "") : "";

        $("lostFoundModalTitle").textContent =
            editing ? "Edit item" : "Add item";
        $("lostFoundModalSub").textContent = editing
            ? "Report #" + editing.id +
                (editing.reporter_name ? " · " + editing.reporter_name : "")
            : "Add a Lost & Found record on behalf of the campus";
        $("lostFoundModalHint").textContent = "";

        $("lostFoundModal").hidden = false;
        $("lfName").focus();
    }

    function closeForm() {
        editing = null;
        $("lostFoundModal").hidden = true;
    }

    function saveForm() {
        var name = $("lfName").value.trim();

        if (!name) {
            toast("Item name cannot be empty", "err");
            $("lfName").focus();
            return;
        }

        var payload = {
            item_name: name,
            item_type: $("lfType").value,
            status: $("lfStatus").value,
            location: $("lfLocation").value.trim(),
            item_date: $("lfDate").value,
            contact: $("lfContact").value.trim(),
            description: $("lfDescription").value.trim()
        };

        var button = $("lostFoundModalSave");
        var isEdit = !!editing;

        button.disabled = true;
        button.textContent = "Saving...";

        var request = isEdit
            ? CC.api("/api/lost-found/" + encodeURIComponent(editing.id), {
                method: "PUT",
                body: payload
            })
            : CC.api("/api/lost-found", {
                method: "POST",
                body: payload
            });

        request.then(function (res) {
            button.disabled = false;
            button.textContent = "Save changes";

            if (!res.ok || !res.data || res.data.success === false) {
                toast(apiMessage(res), "err");
                return;
            }

            closeForm();
            toast(isEdit ? "Item updated" : "Item added", "ok");
            load(true);
        }).catch(function () {
            button.disabled = false;
            button.textContent = "Save changes";
            toast("Cannot reach the CampusConnect backend", "err");
        });
    }

    function removeRow(row) {
        if (!window.confirm('Delete "' + text(row.item_name, "this item") +
            '"?\nThis cannot be undone.')) {
            return;
        }

        CC.api("/api/lost-found/" + encodeURIComponent(row.id), {
            method: "DELETE"
        }).then(function (res) {
            if (!res.ok || !res.data || res.data.success === false) {
                toast(apiMessage(res), "err");
                return;
            }

            toast("Item deleted", "ok");
            load(true);
        }).catch(function () {
            toast("Cannot reach the CampusConnect backend", "err");
        });
    }

    /* =========================================================
       EVENTS
       ========================================================= */

    function init() {
        var body = $("lostFoundBody");
        if (!body) { return; }

        var search = $("lostFoundSearch");
        if (search) { search.addEventListener("input", render); }

        var type = $("lostFoundType");
        if (type) { type.addEventListener("change", render); }

        var status = $("lostFoundStatus");
        if (status) { status.addEventListener("change", render); }

        var refresh = $("lostFoundRefresh");
        if (refresh) {
            refresh.addEventListener("click", function () { load(true); });
        }

        var add = $("lostFoundAdd");
        if (add) {
            add.addEventListener("click", function () { openForm(null); });
        }

        body.addEventListener("click", function (event) {
            var target = event.target;
            if (!target || !target.getAttribute) { return; }

            var editId = target.getAttribute("data-lf-edit");
            if (editId) {
                var row = findRow(editId);
                if (row) { openForm(row); }
                return;
            }

            var deleteId = target.getAttribute("data-lf-delete");
            if (deleteId) {
                var doomed = findRow(deleteId);
                if (doomed) { removeRow(doomed); }
            }
        });

        $("lostFoundModalClose").addEventListener("click", closeForm);
        $("lostFoundModalCancel").addEventListener("click", closeForm);
        $("lostFoundModalSave").addEventListener("click", saveForm);

        $("lostFoundModal").addEventListener("click", function (event) {
            if (event.target === $("lostFoundModal")) { closeForm(); }
        });

        document.addEventListener("keydown", function (event) {
            if (event.key === "Escape" && !$("lostFoundModal").hidden) {
                closeForm();
            }
        });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }

    window.CCAdminLostFound = {
        load: function () { return load(false); },
        reload: function () { return load(true); }
    };
})();
