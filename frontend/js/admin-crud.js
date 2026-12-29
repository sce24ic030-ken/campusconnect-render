/* =========================================================
   admin-crud.js — reusable table + modal CRUD engine for the
   CampusConnect admin console.

   Exposes window.CCAdminCrud.create(config). Each call mounts
   a <section id="view-<view>"> inside the console, a modal
   form on <body>, and registers a manager on
   window.CCAdminViews[view] = { load, reload, openCreate,
   closeForm }. All requests go through CC.api so the admin
   JWT is attached automatically.

   Load AFTER js/cc-session.js. The admin console markup (and
   its #view-overview element) must already be in the DOM.
   ========================================================= */
(function () {
    "use strict";

    var CC = window.CC;
    if (!CC) { return; }

    var VIEWS = window.CCAdminViews = window.CCAdminViews || {};

    var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    /* ---------- small helpers (also exposed for configs) ---------- */

    function $(id) { return document.getElementById(id); }

    function esc(value) { return CC.escapeHtml(value); }

    function text(value, fallback) {
        var v = String(value === null || value === undefined ? "" : value).trim();
        return v || (fallback || "—");
    }

    function truncate(value, length) {
        var v = String(value === null || value === undefined ? "" : value).trim();
        if (v.length <= length) { return v || "—"; }
        return v.slice(0, length - 1) + "\u2026";
    }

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

    function prettyDate(value) {
        var iso = isoDate(value);
        if (!iso) { return "—"; }
        var parts = iso.split("-");
        return Number(parts[2]) + " " + (MONTHS[Number(parts[1]) - 1] || parts[1]) +
            " " + parts[0];
    }

    function hm(value) {
        if (!value) { return ""; }
        return String(value).slice(0, 5);
    }

    function clock12(value) {
        var t = hm(value);
        if (!t) { return ""; }
        var bits = t.split(":");
        var hour = Number(bits[0]);
        var suffix = hour >= 12 ? "PM" : "AM";
        hour = hour % 12 || 12;
        return hour + ":" + (bits[1] || "00") + " " + suffix;
    }

    function clockRange(start, end) {
        if (!start && !end) { return "—"; }
        var from = start ? clock12(start) : "?";
        var to = end ? clock12(end) : "?";
        return from + " \u2013 " + to;
    }

    function tone(value) {
        return String(value === null || value === undefined ? "" : value)
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "");
    }

    function badge(value, kind) {
        var label = text(value);
        var cls = kind || tone(label);
        if (!cls) { cls = "neutral"; }
        return '<span class="admin-badge ' + esc(cls) + '">' + esc(label) + "</span>";
    }

    function cap(value) {
        var s = String(value || "");
        return s.charAt(0).toUpperCase() + s.slice(1);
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

    function pickList(res) {
        var body = res && res.data;
        if (Array.isArray(body)) { return body; }
        if (body && Array.isArray(body.data)) { return body.data; }
        return null;
    }

    function optionList(options) {
        if (typeof options === "function") { options = options(); }
        return (options || []).map(function (o) {
            if (o && typeof o === "object" && !Array.isArray(o)) {
                return { value: String(o.value), label: String(o.label) };
            }
            return { value: String(o), label: String(o) };
        });
    }

    /* =========================================================
       FACTORY
       ========================================================= */

    function create(config) {
        var view = config.view;
        var noun = config.noun || view;
        var nounCap = cap(noun);
        var fields = config.fields || [];
        var columns = config.columns || [];
        var filters = config.filters || [];
        var hasActions = config.actions !== false;
        var canAdd = !config.noAdd;
        var rows = [];
        var loaded = false;
        var inFlight = null;
        var editing = null;
        var opening = false;
        var sourceData = {};

        if (!view || VIEWS[view]) { return VIEWS[view]; }

        var countId = view + "Count";
        var searchId = view + "Search";
        var bodyId = view + "Body";
        var refreshId = view + "Refresh";
        var addId = view + "Add";
        var modalId = view + "CrudModal";

        function fieldDomId(f) { return view + "F_" + f.name; }

        /* ---------- container ---------- */

        function mountPoint() {
            var anchor = $("view-overview") || $("view-users");
            return anchor ? anchor.parentNode : null;
        }

        var root;
        var body;
        var modal;
        var web = null;

        function buildSection() {
            var parent = mountPoint();
            if (!parent) { return false; }

            var existing = $("view-" + view);
            if (existing && existing.parentNode) { existing.parentNode.removeChild(existing); }

            var filterHtml = filters.map(function (f, idx) {
                return '<select id="' + view + 'Filter' + idx + '">' +
                    '<option value="">' + esc(f.label || "All") + '</option>' +
                    '</select>';
            }).join("");

            var headHtml = columns.map(function (col) {
                return "<th>" + esc(col.label) + "</th>";
            }).join("") + (hasActions ? "<th>Actions</th>" : "");

            var section = document.createElement("section");
            section.id = "view-" + view;
            section.hidden = true;

            section.innerHTML =
                '<div class="admin-section-head">' +
                    '<div>' +
                        '<h2>' + esc(config.title || nounCap + "s") + '</h2>' +
                        '<p id="' + countId + '">' + esc(config.loadingText || ("Loading " + (config.countUnit || noun + "s") + "...")) + '</p>' +
                    '</div>' +
                    '<div class="admin-toolbar">' +
                        (config.noSearch ? "" :
                            '<input id="' + searchId + '" type="text" autocomplete="off" placeholder="' +
                            esc(config.searchPlaceholder || ("Search " + (config.countUnit || noun + "s") + "...")) + '">') +
                        filterHtml +
                        '<button class="admin-btn ghost" type="button" id="' + refreshId + '">&#8635; Refresh</button>' +
                        (canAdd
                            ? '<button class="admin-btn" type="button" id="' + addId + '">' +
                                esc(config.addLabel || ("+ Add " + nounCap)) + '</button>'
                            : "") +
                    '</div>' +
                '</div>' +
                '<div class="admin-card">' +
                    '<table class="admin-table">' +
                        '<thead><tr>' + headHtml + '</tr></thead>' +
                        '<tbody id="' + bodyId + '">' +
                            '<tr><td colspan="' + (columns.length + (hasActions ? 1 : 0)) +
                            '" class="admin-empty">' +
                            esc(config.loadingText || "Loading...") + '</td></tr>' +
                        '</tbody>' +
                    '</table>' +
                '</div>';

            parent.appendChild(section);
            root = section;
            body = $(bodyId);
            return true;
        }

        function buildModal() {
            var old = $(modalId);
            if (old && old.parentNode) { old.parentNode.removeChild(old); }

            var fieldsHtml = fields.map(function (f) {
                var id = fieldDomId(f);
                var wrapClass = "admin-field" + ((f.full || f.type === "textarea") ? " full" : "");
                var control;

                if (f.type === "textarea") {
                    control = '<textarea id="' + id + '" rows="3"' +
                        (f.placeholder ? ' placeholder="' + esc(f.placeholder) + '"' : "") +
                        '></textarea>';
                } else if (f.type === "select") {
                    control = '<select id="' + id + '"></select>';
                } else {
                    control = '<input id="' + id + '" type="' + esc(f.type || "text") + '"' +
                        ' autocomplete="off"' +
                        (f.placeholder ? ' placeholder="' + esc(f.placeholder) + '"' : "") +
                        (f.min !== undefined ? ' min="' + esc(f.min) + '"' : "") +
                        (f.max !== undefined ? ' max="' + esc(f.max) + '"' : "") +
                        (f.step !== undefined ? ' step="' + esc(f.step) + '"' : "") +
                        '>';
                }

                return '<div class="' + wrapClass + '" data-field-wrap="' + esc(f.name) + '">' +
                    '<label for="' + id + '">' + esc(f.label) + (f.required ? " *" : "") + '</label>' +
                    control +
                    '</div>';
            }).join("");

            modal = document.createElement("div");
            modal.className = "admin-modal";
            modal.id = modalId;
            modal.hidden = true;

            modal.innerHTML =
                '<div class="admin-modal-box" role="dialog" aria-modal="true" aria-labelledby="' +
                    esc(view) + 'ModalTitle">' +
                    '<div class="admin-modal-top">' +
                        '<div>' +
                            '<h3 id="' + esc(view) + 'ModalTitle"></h3>' +
                            '<small id="' + esc(view) + 'ModalSub"></small>' +
                        '</div>' +
                        '<button class="admin-modal-close" type="button" data-crud-close aria-label="Close">&#10005;</button>' +
                    '</div>' +
                    '<div class="admin-form">' +
                        fieldsHtml +
                        '<div class="admin-form-foot">' +
                            '<span class="admin-hint" id="' + esc(view) + 'ModalHint"></span>' +
                            '<div class="admin-actions">' +
                                '<button class="admin-btn ghost" type="button" data-crud-cancel>Cancel</button> ' +
                                '<button class="admin-btn" type="button" data-crud-save>' +
                                    esc(config.saveLabel || "Save changes") + '</button>' +
                            '</div>' +
                        '</div>' +
                    '</div>' +
                '</div>';

            document.body.appendChild(modal);

            modal.querySelector("[data-crud-close]").addEventListener("click", closeForm);
            modal.querySelector("[data-crud-cancel]").addEventListener("click", closeForm);
            modal.querySelector("[data-crud-save]").addEventListener("click", saveForm);
            modal.addEventListener("click", function (event) {
                if (event.target === modal) { closeForm(); }
            });
        }

        /* ---------- sources (async select data such as students / courses) ---------- */

        function loadSource(name) {
            var def = (config.sources || {})[name];
            if (!def) { return Promise.resolve([]); }
            if (sourceData[name] && sourceData[name].rows) {
                return Promise.resolve(sourceData[name].rows);
            }
            if (sourceData[name] && sourceData[name].promise) {
                return sourceData[name].promise;
            }

            var url = typeof def.url === "function" ? def.url() : def.url;
            var promise = CC.api(url).then(function (res) {
                var list = pickList(res) || [];
                if (def.filter) { list = list.filter(def.filter); }
                var mapped = def.map ? list.map(def.map) : list.map(function (item) {
                    return { value: String(item.id), label: text(item.name, "#" + item.id) };
                });
                sourceData[name] = { rows: mapped };
                return mapped;
            }).catch(function () {
                sourceData[name] = { rows: [] };
                return [];
            });

            sourceData[name] = { promise: promise };
            return promise;
        }

        function loadAllSources() {
            var names = Object.keys(config.sources || {});
            if (!names.length) { return Promise.resolve(); }
            return Promise.all(names.map(loadSource));
        }

        /* ---------- list ---------- */

        function searchBlob(row) {
            var blob;
            if (config.search) {
                blob = config.search(row);
            } else {
                blob = (config.searchKeys || []).map(function (key) {
                    return row[key];
                }).join(" ");
            }
            return String(blob === null || blob === undefined ? "" : blob).toLowerCase();
        }

        function filteredRows() {
            var search = (!config.noSearch && $(searchId))
                ? $(searchId).value.trim().toLowerCase() : "";

            return rows.filter(function (row) {
                for (var i = 0; i < filters.length; i++) {
                    var f = filters[i];
                    var el = $(view + "Filter" + i);
                    var value = el ? el.value : "";
                    if (!value) { continue; }
                    if (f.match) {
                        if (!f.match(row, value)) { return false; }
                    } else if (String(row[f.field] === null || row[f.field] === undefined
                            ? "" : row[f.field]) !== value) {
                        return false;
                    }
                }

                if (!search) { return true; }
                return searchBlob(row).indexOf(search) !== -1;
            });
        }

        function rebuildFilters() {
            filters.forEach(function (f, idx) {
                var select = $(view + "Filter" + idx);
                if (!select) { return; }

                var current = select.value;
                var list = optionList(typeof f.options === "function" ? f.options(rows) : (f.options || []));

                if (f.field) {
                    rows.forEach(function (row) {
                        var value = row[f.field];
                        if (value === null || value === undefined) { return; }
                        value = String(value);
                        if (!value) { return; }
                        for (var k = 0; k < list.length; k++) {
                            if (list[k].value === value) { return; }
                        }
                        list.push({ value: value, label: value });
                    });
                }

                select.innerHTML = '<option value="">' + esc(f.label || "All") + '</option>' +
                    list.map(function (o) {
                        return '<option value="' + esc(o.value) + '">' + esc(o.label) + '</option>';
                    }).join("");

                if (current && list.some(function (o) { return o.value === current; })) {
                    select.value = current;
                }
            });
        }

        function emptyRow(message) {
            return '<tr><td colspan="' + (columns.length + (hasActions ? 1 : 0)) +
                '" class="admin-empty">' + message + '</td></tr>';
        }

        function cellHtml(col, row) {
            if (typeof col.render === "function") {
                return col.render(row, { esc: esc, text: text, badge: badge,
                    prettyDate: prettyDate, isoDate: isoDate, hm: hm,
                    clockRange: clockRange, truncate: truncate });
            }
            var value = esc(text(row[col.key]));
            return col.strong ? "<strong>" + value + "</strong>" : value;
        }

        function render() {
            if (!body) { return; }

            var visible = filteredRows();
            var count = $(countId);
            if (count) {
                count.textContent = visible.length + " of " + rows.length + " " +
                    (config.countUnit || (noun + "s"));
            }

            if (!visible.length) {
                body.innerHTML = emptyRow(rows.length
                    ? esc(config.noMatchText || ("No " + (config.countUnit || noun + "s") + " match your filters."))
                    : esc(config.emptyText || ("No " + (config.countUnit || noun + "s") + " yet.")));
                return;
            }

            body.innerHTML = visible.map(function (row) {
                var cells = columns.map(function (col) {
                    return "<td>" + cellHtml(col, row) + "</td>";
                }).join("");

                var actions = "";
                if (hasActions) {
                    var canEdit = config.canEdit ? config.canEdit(row) : true;
                    var canDelete = config.canDelete ? config.canDelete(row) : true;
                    actions = '<td class="admin-actions">' +
                        (canEdit
                            ? '<button class="admin-btn ghost sm" type="button" data-crud-edit="' +
                                esc(row.id) + '">Edit</button> '
                            : "") +
                        (canDelete
                            ? '<button class="admin-btn ghost sm danger" type="button" data-crud-delete="' +
                                esc(row.id) + '">Delete</button>'
                            : "") +
                        "</td>";
                }

                return "<tr>" + cells + actions + "</tr>";
            }).join("");
        }

        function load(force) {
            if (!body) { return Promise.resolve(); }

            if (loaded && !force) {
                render();
                return Promise.resolve();
            }

            if (inFlight) { return inFlight; }

            if (!rows.length) {
                body.innerHTML = emptyRow(esc(config.loadingText || "Loading..."));
            }

            var url = typeof config.listUrl === "function" ? config.listUrl() : (config.listUrl || config.api);

            inFlight = CC.api(url).then(function (res) {
                var list = pickList(res);

                if (!res.ok || !list) {
                    loaded = false;
                    if (!rows.length) {
                        body.innerHTML = emptyRow("Could not load " +
                            esc(config.countUnit || noun + "s") + ": " +
                            esc(apiMessage(res)));
                    }
                    toast("Could not load " + (config.countUnit || noun + "s"), "err");
                    return;
                }

                rows = list;
                loaded = true;
                rebuildFilters();
                render();
            }).catch(function () {
                loaded = false;
                if (!rows.length) {
                    body.innerHTML = emptyRow("Cannot reach the CampusConnect backend.");
                }
                toast("Cannot reach the CampusConnect backend", "err");
            }).then(function (value) {
                inFlight = null;
                return value;
            });

            return inFlight;
        }

        /* ---------- form ---------- */

        function findRow(id) {
            var wanted = String(id);
            for (var i = 0; i < rows.length; i++) {
                if (String(rows[i].id) === wanted) { return rows[i]; }
            }
            return null;
        }

        function fieldVisible(f) {
            if (f.createOnly && editing) { return false; }
            if (f.editOnly && !editing) { return false; }
            return true;
        }

        function syncFieldVisibility() {
            fields.forEach(function (f) {
                var wrap = modal.querySelector('[data-field-wrap="' + f.name + '"]');
                if (!wrap) { return; }
                var visible = fieldVisible(f);
                wrap.hidden = !visible;
                wrap.style.display = visible ? "" : "none";
            });
        }

        function fillSelect(f, value) {
            var select = $(fieldDomId(f));
            if (!select) { return; }

            var list;
            if (f.source) {
                list = (sourceData[f.source] && sourceData[f.source].rows) || [];
            } else {
                list = optionList(f.options);
            }

            list = list.slice();

            var current = value === null || value === undefined ? "" : String(value);
            if (current && !list.some(function (o) { return o.value === current; })) {
                list.push({ value: current, label: current });
            }

            if (!list.length) {
                select.innerHTML = '<option value="">' + esc(f.emptyLabel || "No options available") + '</option>';
                return;
            }

            select.innerHTML = (f.allowEmpty === false ? "" :
                '<option value="">' + esc(f.placeholder || "— select —") + '</option>') +
                list.map(function (o) {
                    return '<option value="' + esc(o.value) + '">' + esc(o.label) + '</option>';
                }).join("");

            select.value = list.some(function (o) { return o.value === current; }) ? current : "";
        }

        function openForm(row) {
            if (opening) { return; }
            opening = true;

            loadAllSources().then(function () {
                opening = false;
                editing = row || null;

                var formValues = row && config.toForm ? config.toForm(row) : {};
                var defaults = config.defaults || {};

                fields.forEach(function (f) {
                    var el = $(fieldDomId(f));
                    if (!el) { return; }

                    var value;
                    if (row && Object.prototype.hasOwnProperty.call(formValues, f.name)) {
                        value = formValues[f.name];
                    } else if (!row && Object.prototype.hasOwnProperty.call(defaults, f.name)) {
                        value = defaults[f.name];
                    } else if (row && f.type !== "select") {
                        value = row[f.name];
                    } else {
                        value = "";
                    }

                    if (f.type === "select") {
                        fillSelect(f, value);
                    } else {
                        el.value = (value === null || value === undefined) ? "" : String(value);
                    }
                });

                syncFieldVisibility();

                $(view + "ModalTitle").textContent = editing
                    ? (config.editTitle || ("Edit " + noun))
                    : (config.addTitle || ("Add " + noun));
                $(view + "ModalSub").textContent = editing
                    ? (config.subtitleOf ? config.subtitleOf(editing) : ("#" + editing.id))
                    : (config.addSubtitle || "");
                $(view + "ModalHint").textContent = "";

                modal.hidden = false;

                for (var i = 0; i < fields.length; i++) {
                    if (!fieldVisible(fields[i])) { continue; }
                    var first = $(fieldDomId(fields[i]));
                    if (first) { first.focus(); break; }
                }
            });
        }

        function closeForm() {
            editing = null;
            if (modal) { modal.hidden = true; }
        }

        function saveForm() {
            var values = {};

            for (var i = 0; i < fields.length; i++) {
                var f = fields[i];
                if (!fieldVisible(f)) { continue; }
                var el = $(fieldDomId(f));
                var value = el ? el.value : "";
                values[f.name] = f.type === "textarea" || f.type === "text" ||
                    f.type === "email" || f.type === "number" ? String(value).trim() : value;

                if (f.required && !String(value).trim()) {
                    toast(f.label + " is required", "err");
                    if (el) { el.focus(); }
                    return;
                }
            }

            if (config.validate) {
                var message = config.validate(values, editing);
                if (message) {
                    toast(message, "err");
                    return;
                }
            }

            var button = modal.querySelector("[data-crud-save]");
            var label = button.textContent;
            button.disabled = true;
            button.textContent = "Saving...";

            function restore() {
                button.disabled = false;
                button.textContent = label;
            }

            var request;
            if (config.submit) {
                request = config.submit(values, editing);
                if (!request || typeof request.then !== "function") {
                    request = Promise.resolve(request);
                }
            } else {
                var payload = config.toPayload ? config.toPayload(values, editing) : values;
                request = editing
                    ? CC.api(config.api + "/" + encodeURIComponent(editing.id), {
                        method: "PUT", body: payload
                    })
                    : CC.api(config.api, { method: "POST", body: payload });
            }

            request.then(function (res) {
                restore();

                if (!res || res.ok === false || !res.data || res.data.success === false) {
                    toast(apiMessage(res) || ("Could not save " + noun), "err");
                    return;
                }

                var wasEdit = !!editing;
                closeForm();

                var message = config.successMessage
                    ? config.successMessage(res, wasEdit)
                    : (nounCap + (wasEdit ? " updated" : " created"));
                toast(message, "ok");

                load(true);
                if (config.afterChange) { config.afterChange(res, wasEdit); }
            }).catch(function () {
                restore();
                toast("Cannot reach the CampusConnect backend", "err");
            });
        }

        function removeRow(row) {
            var label = config.titleOf ? config.titleOf(row) : ("this " + noun);
            if (!window.confirm('Delete "' + label + '"?\nThis cannot be undone.')) {
                return;
            }

            CC.api(config.api + "/" + encodeURIComponent(row.id), {
                method: "DELETE"
            }).then(function (res) {
                if (!res.ok || !res.data || res.data.success === false) {
                    toast(apiMessage(res), "err");
                    return;
                }
                toast(nounCap + " deleted", "ok");
                load(true);
                if (config.afterChange) { config.afterChange(res, "delete"); }
            }).catch(function () {
                toast("Cannot reach the CampusConnect backend", "err");
            });
        }

        /* ---------- events ---------- */

        function init() {
            if (!body) { return; }

            if (!config.noSearch) {
                var search = $(searchId);
                if (search) { search.addEventListener("input", render); }
            }

            filters.forEach(function (f, idx) {
                var select = $(view + "Filter" + idx);
                if (select) { select.addEventListener("change", render); }
            });

            var refresh = $(refreshId);
            if (refresh) {
                refresh.addEventListener("click", function () { load(true); });
            }

            var add = $(addId);
            if (add) {
                add.addEventListener("click", function () { openForm(null); });
            }

            body.addEventListener("click", function (event) {
                var target = event.target;
                if (!target || !target.getAttribute) { return; }

                var editId = target.getAttribute("data-crud-edit");
                if (editId) {
                    var row = findRow(editId);
                    if (row) { openForm(row); }
                    return;
                }

                var deleteId = target.getAttribute("data-crud-delete");
                if (deleteId) {
                    var doomed = findRow(deleteId);
                    if (doomed) { removeRow(doomed); }
                }
            });

            document.addEventListener("keydown", function (event) {
                if (event.key === "Escape" && modal && !modal.hidden) {
                    closeForm();
                }
            });
        }

        function boot() {
            if (!buildSection()) { return false; }
            buildModal();
            init();
            return true;
        }

        if (!boot()) {
            if (document.readyState === "loading") {
                document.addEventListener("DOMContentLoaded", boot);
            }
        }

        var manager = {
            view: view,
            load: function () { return load(false); },
            reload: function () { return load(true); },
            openCreate: function () { openForm(null); },
            closeForm: closeForm,
            rows: function () { return rows.slice(); }
        };

        VIEWS[view] = manager;
        return manager;
    }

    window.CCAdminCrud = {
        create: create,
        helpers: {
            esc: esc,
            text: text,
            truncate: truncate,
            isoDate: isoDate,
            prettyDate: prettyDate,
            hm: hm,
            clock12: clock12,
            clockRange: clockRange,
            tone: tone,
            badge: badge,
            cap: cap,
            toast: toast,
            apiMessage: apiMessage,
            pickList: pickList,
            optionList: optionList
        }
    };
})();
