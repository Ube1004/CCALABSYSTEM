from flask import Flask, jsonify, render_template, redirect, request, url_for, g
import sqlite3
import logging
from datetime import datetime, date
from zoneinfo import ZoneInfo
from flask import session
import base64
import os
from functools import wraps
from werkzeug.security import generate_password_hash, check_password_hash
from pathlib import Path
from collections import defaultdict
import re


app = Flask(__name__)
app.secret_key = "supersecretkey"

#Globarr varr
dateFiled = datetime.now()
LOG_FILE = os.path.join(app.root_path, 'AccountLoginAttempt.txt')
# ============================================================
# DATABASE PATH
# ============================================================

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = BASE_DIR / "sql.db"


# ============================================================
# RENDERING PAGES
# ============================================================

# @app.route('/login', methods=['POST'])
# def login():

#     data = request.get_json()

#     username = data.get('username')
#     password = str(data.get('password'))

#     conn = sqlite3.connect(DB_PATH, timeout=5)
#     conn.row_factory = sqlite3.Row

#     cur = conn.cursor()

#     cur.execute("""
#         SELECT * FROM Users
#         WHERE Name = ?
#     """, (username,))

#     user = cur.fetchone()

#     conn.close()

#     if user and check_password_hash(user["Password"], password):

#         session['username'] = user['Name']
#         session['role'] = user['Status']
#         session['userId'] = user['UserID']

#         print("LOGIN SESSION:", dict(session))

#         return jsonify({
#             "success": True,
#             "username": user['Name'],
#             "role": user['Status'],
#             "userId": user['UserID']
#         })

#     return jsonify({
#         "success": False,
#         "message": "Invalid username or password."
#     }), 401



from datetime import datetime
import sqlite3

def checkReservationConflict(item_ids, date, start_time, end_time, current_id=None):

    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row

    conflicts = []

    # Convert requested times
    new_start = datetime.strptime(start_time, "%I:%M %p")
    new_end = datetime.strptime(end_time, "%I:%M %p")

    if new_start >= new_end:
        conn.close()
        return {"error": "Invalid reservation time."}

    for item_id in item_ids:

        existing = conn.execute("""
            SELECT reservationID, ID, time, endTime
            FROM Reservation
            WHERE ItemID = ?
            AND dateOfUse = ?
        """, (item_id, date)).fetchall()

        for row in existing:

            # Ignore the reservation being edited
            if current_id is not None and row["ID"] == current_id:
                continue

            # Cannot safely determine overlap without both times
            if not row["time"] or not row["endTime"]:
                conflicts.append({
                    "ItemID": item_id,
                    "reservationID": row["reservationID"],
                    "reason": "Existing reservation has incomplete time."
                })
                continue

            old_start = datetime.strptime(
                row["time"], "%I:%M %p"
            )

            old_end = datetime.strptime(
                row["endTime"], "%I:%M %p"
            )

            if new_start < old_end and new_end > old_start:

                conflicts.append({
                    "ItemID": item_id,
                    "reservationID": row["reservationID"],
                    "reason": "Time overlaps an existing reservation."
                })

    conn.close()

    return conflicts


TABLES = {
    "items":       ("Items", "ItemID"),
    "borrowers":   ("Borrower", "SchoolID"),
    "logs":        ("Log", "LogID"),
    "reservations": ("Reservation", "reservationID"),
    "breakage":    ("BreakageReport", "breakageID"),
    "users":       ("Users", "userId"),
}


def get_db():
    if "db" not in g:
        g.db = sqlite3.connect(DB_PATH)
        g.db.row_factory = sqlite3.Row
        g.db.execute("PRAGMA foreign_keys = ON")  # enforce FK checks
    return g.db


@app.teardown_appcontext
def close_db(_exc):
    db = g.pop("db", None)
    if db is not None:
        db.close()


def get_students():
    """Borrower IDs + names for student-ID autocomplete.
    Pass the result to any template that uses the student_datalist macro."""
    return get_db().execute("""
        SELECT SchoolID, BorrowerName
        FROM Borrower
        WHERE SchoolID IS NOT NULL AND TRIM(SchoolID) != ''
        ORDER BY BorrowerName COLLATE NOCASE
    """).fetchall()


def isLogin(func):
    @wraps(func)
    def wrapper(*args, **kwargs):
        def deny():
            if request.is_json or request.path.startswith('/api'):
                return jsonify({"success": False, "message": "Not logged in."}), 401
            return redirect(url_for('gotologin'))

        if 'userId' not in session:
            return deny()

        conn = sqlite3.connect(DB_PATH, timeout=5)
        cur = conn.cursor()
        cur.execute("SELECT verified FROM Users WHERE userId = ?", (session['userId'],))
        row = cur.fetchone()
        conn.close()

        if row is None or row[0] != 1:
            session.clear()
            return deny()

        return func(*args, **kwargs)
    return wrapper

# ============================================================
# SHARED HELPERS (dates, validation, access)
# ============================================================
BORROWER_ROLES = ("Student", "Teacher", "Others")

# Letters only (any language), plus the separators real names need:
# space . ' -   e.g. "Ma. Teresa De la Cruz", "O'Neil", "Dela-Cruz Jr."
NAME_RE = re.compile(r"^[^\W\d_]+(?:[ .'\u2019\-]+[^\W\d_]+)*\.?$")
CONTACT_RE = re.compile(r"^09\d{9}$")           # 11 digits, PH mobile format


def ph_today():
    return datetime.now(ZoneInfo("Asia/Manila")).date()


def valid_name(value):
    return bool(NAME_RE.match((value or "").strip()))


def valid_contact(value):
    return bool(CONTACT_RE.match((value or "").strip()))


NAME_ERROR = "{label} must contain letters only (no numbers or symbols)."
CONTACT_ERROR = "Contact number must be numbers only: 11 digits, like 09123456789."


def superadmin_required(func):
    """Login + superAdmin role. Pages redirect to the dashboard, API calls get a 403."""
    @wraps(func)
    def wrapper(*args, **kwargs):
        if session.get('role') != 'superAdmin':
            if request.method != 'GET' or request.is_json or request.path.startswith('/api'):
                return jsonify(success=False, message="Only a superAdmin can do this."), 403
            return redirect(url_for('dashboard'))
        return func(*args, **kwargs)
    return isLogin(wrapper)


## check code
def isValidItemCode(cursor, itemCode):
    if not itemCode:
        return False

    itemCode = itemCode.strip().upper()

    cursor.execute("""
        SELECT 1
        FROM Items
        WHERE UPPER(TRIM(Code)) = ?
    """, (itemCode,))

    return cursor.fetchone() is not None    

# ============================================================
# REQUISITION MATERIALS (availability dropdown + item codes)
# ============================================================
# When True, units on a submitted requisition are marked BORROWED so they
# can't be picked again. Set to False to only record the codes.
REQUISITION_MARKS_BORROWED = True


def get_requisition_materials():
    """One entry per material (Items.Type) with how many units are
    available / borrowed. Used to build the Requisition dropdown."""
    rows = get_db().execute("""
        SELECT TRIM(Type) AS name,
               SUM(UPPER(TRIM(Status)) = 'AVAILABLE') AS available,
               SUM(UPPER(TRIM(Status)) = 'BORROWED')  AS borrowed,
               COUNT(*) AS total
        FROM Items
        WHERE Type IS NOT NULL AND TRIM(Type) != ''
        GROUP BY UPPER(TRIM(Type))
        ORDER BY name COLLATE NOCASE
    """).fetchall()
    return [dict(r) for r in rows]


def check_requisition_code(db, code, material):
    """Is this item code a real, AVAILABLE unit of `material`?
    `db` can be a connection or a cursor. Returns (ok, message)."""
    code = (code or "").strip().upper()
    if not code:
        return False, "Enter an item code."

    row = db.execute(
        "SELECT Code, Type, Status FROM Items WHERE UPPER(TRIM(Code)) = ?",
        (code,)
    ).fetchone()

    if row is None:
        return False, f"Item code {code} was not found."

    itemType = (row[1] or "").strip()
    if material and itemType.upper() != material.strip().upper():
        return False, f"{code} is a {itemType}, not {material.strip()}."

    status = (row[2] or "").strip().upper()
    if status != "AVAILABLE":
        return False, f"{code} is not available (status: {status.title() or 'Unknown'})."

    return True, "Available"


@app.route('/requisitionCheckCode')
@isLogin
def requisition_check_code():
    code = request.args.get('code', '').strip().upper()
    material = request.args.get('type', '').strip()
    ok, message = check_requisition_code(get_db(), code, material)
    return jsonify(ok=ok, code=code, message=message)


@app.route('/borrowCodes')
@isLogin
def borrow_codes():
    """Every unit (code + material + status) for the Borrow form's Manual Add dropdown.
    Units that are not AVAILABLE are listed greyed out and cannot be picked."""
    rows = get_db().execute("""
        SELECT TRIM(Code), TRIM(Type), TRIM(Status) FROM Items
        WHERE Code IS NOT NULL AND TRIM(Code) != ''
        ORDER BY Type COLLATE NOCASE, Code COLLATE NOCASE
    """).fetchall()
    return jsonify(codes=[{
        "code": code.upper(),
        "type": type_ or "",
        "status": (status or "").title() or "Unknown",
        "available": (status or "").upper() == "AVAILABLE",
    } for code, type_, status in rows])


@app.route('/requisitionCodes')
@isLogin
def requisition_codes():
    """Every item code of one material with its status, for the Requisition
    code dropdown (unavailable ones are shown greyed out, not selectable)."""
    material = request.args.get('type', '').strip()
    rows = get_db().execute("""
        SELECT TRIM(Code), TRIM(Status) FROM Items
        WHERE UPPER(TRIM(Type)) = UPPER(?)
          AND Code IS NOT NULL AND TRIM(Code) != ''
        ORDER BY Code COLLATE NOCASE
    """, (material,)).fetchall()

    codes = []
    for code, status in rows:
        status = (status or '').strip()
        codes.append({
            "code": code.upper(),
            "status": status.title() or "Unknown",
            "available": status.upper() == "AVAILABLE",
        })
    return jsonify(codes=codes)


@app.route('/checkItemCode', methods=['POST'])
@isLogin
def checkItemCode():
    itemCode = request.form.get('itemCode', '').strip().upper()

    conn = sqlite3.connect(DB_PATH, timeout=5)
    cursor = conn.cursor()

    try:
        valid = isValidItemCode(cursor, itemCode)

        return {
            "valid": valid,
            "message": "" if valid else "Invalid item code! Please check the code."
        }
    finally:
        conn.close()    

@app.route('/logout')
def logout():
    session.clear()
    return render_template('login.html')




@app.route('/getItem', methods=['POST'])
@isLogin
def getItem():

    data = request.get_json()
    ItemId = data.get('itemId')

    conn = sqlite3.connect(DB_PATH, timeout=5)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()

    cursor.execute("""
        SELECT * FROM Items WHERE ItemID = ?
    """, (ItemId,))

    item = cursor.fetchone()

    if item is None:
        conn.close()
        return jsonify({"error": "Item not found."}), 404

    # Every item of this type, with the current borrower (if any).
    # An item counts as "out" when it has a Log row with no DateReturned.
    cursor.execute("""
        SELECT
            Items.*,
            Borrower.SchoolID AS BorrowerID,
            Borrower.BorrowerName AS BorrowerName
        FROM Items
        LEFT JOIN Log
            ON Log.ItemID = Items.ItemID
            AND Log.DateReturned IS NULL
        LEFT JOIN Borrower
            ON Borrower.SchoolID = Log.SchoolID
        WHERE Items.Type = ?
        GROUP BY Items.ItemID
        ORDER BY Items.Code
    """, (item["Type"],))

    all_items = [dict(x) for x in cursor.fetchall()]

    conn.close()

    def status_of(row):
        return (row.get("Status") or "").strip().upper()

    # Only show a borrower while the item is actually marked BORROWED
    for row in all_items:
        if status_of(row) != "BORROWED":
            row["BorrowerID"] = None
            row["BorrowerName"] = None

    return jsonify({
        "item": dict(item),
        "items": all_items,
        "available": [x for x in all_items if status_of(x) == "AVAILABLE"],
        "borrowed": [x for x in all_items if status_of(x) == "BORROWED"],
        "other": [x for x in all_items if status_of(x) not in ("AVAILABLE", "BORROWED")]
    })


VALID_ITEM_STATUSES = {"AVAILABLE", "BORROWED", "BROKEN", "FORFIX"}


@app.route('/updateItem', methods=['POST'])
@isLogin
def updateItem():

    if session.get('role') != 'superAdmin':
        return jsonify({"success": False, "message": "Not allowed."}), 403

    data = request.get_json(silent=True) or {}

    item_id = data.get('itemId')
    status = (data.get('status') or '').strip().upper()
    remarks = (data.get('remarks') or '').strip()

    if not item_id:
        return jsonify({"success": False, "message": "Missing item."}), 400

    if status not in VALID_ITEM_STATUSES:
        return jsonify({"success": False, "message": "Invalid status."}), 400

    conn = sqlite3.connect(DB_PATH, timeout=5)

    try:
        cursor = conn.cursor()

        cursor.execute("""
            UPDATE Items
            SET Status = ?, Remarks = ?
            WHERE ItemID = ?
        """, (status, remarks, item_id))

        if cursor.rowcount == 0:
            conn.rollback()
            return jsonify({"success": False, "message": "Item not found."}), 404

        conn.commit()

        return jsonify({"success": True, "status": status, "remarks": remarks})

    except Exception:
        conn.rollback()
        app.logger.exception("Error updating item")
        return jsonify({"success": False, "message": "Failed to update item."}), 500

    finally:
        conn.close()


@app.route('/borrow')
@isLogin
def borrow():

    conn = sqlite3.connect(DB_PATH, timeout=5)
    conn.row_factory = sqlite3.Row

    cursor = conn.cursor()

    cursor.execute("""
    SELECT
        MIN(Items.ItemID) AS ItemID,
        Items.Category,
        TRIM(Items.Class) AS Class,
        Items.Type,
        Items.Remarks,
        COUNT(DISTINCT Items.ItemID) AS Quantity,
        COUNT(DISTINCT Reservation.ReservationID) AS reservedItems,
        COUNT(DISTINCT CASE WHEN UPPER(TRIM(Items.Status)) = 'AVAILABLE'
                            THEN Items.ItemID END) AS availableItems,
        COUNT(DISTINCT CASE WHEN UPPER(TRIM(Items.Status)) = 'BROKEN'
                            THEN Items.ItemID END) AS brokenItems,
        COUNT(DISTINCT CASE WHEN UPPER(TRIM(Items.Status)) NOT IN ('AVAILABLE', 'BROKEN')
                            THEN Items.ItemID END) AS otherItems
    FROM Items
    LEFT JOIN Reservation
        ON Items.ItemID = Reservation.ItemID
        AND (Reservation.returnedAt IS NULL OR TRIM(Reservation.returnedAt) = '')
    GROUP BY
        Items.Category,
        TRIM(Items.Class),
        Items.Type,
        Items.Remarks
""")

    items = [dict(r) for r in cursor.fetchall()]

    # Item codes shown beside each inventory row (same grouping as the query above)
    cursor.execute("""
        SELECT Category, TRIM(Class) AS Class, Type, Remarks, Code
        FROM Items
        WHERE Code IS NOT NULL AND TRIM(Code) <> ''
        ORDER BY Code
    """)
    codes_by_group = defaultdict(list)
    for r in cursor.fetchall():
        codes_by_group[(r["Category"], r["Class"], r["Type"], r["Remarks"])].append(r["Code"].strip())

    for item in items:
        item["Codes"] = codes_by_group.get(
            (item["Category"], item["Class"], item["Type"], item["Remarks"]), [])

    conn.close()

    return render_template('borrow.html', items=items, students=get_students(), materials=get_requisition_materials(), dateFiled = dateFiled)


@app.route('/')
def home():
    return render_template('home.html')


@app.route('/gotologin')
def gotologin():
    return render_template('login.html')

def get_top_sections(cur, limit=10):
    """Sections (course / year & section) that take the most items.
    Counts three sources: borrow slips, requisition slips and reservations."""
    cur.execute("""
        SELECT section,
               SUM(CASE WHEN src = 'borrow'      THEN n ELSE 0 END) AS borrowed,
               SUM(CASE WHEN src = 'requisition' THEN n ELSE 0 END) AS requisitioned,
               SUM(CASE WHEN src = 'reservation' THEN n ELSE 0 END) AS reserved,
               SUM(n) AS total
        FROM (
            SELECT UPPER(TRIM(BorrowSlip.CourseSection)) AS section,
                   'borrow' AS src, COUNT(Log.LogID) AS n
            FROM Log JOIN BorrowSlip ON Log.SlipID = BorrowSlip.SlipID
            WHERE TRIM(COALESCE(BorrowSlip.CourseSection, '')) <> ''
            GROUP BY 1

            UNION ALL
            SELECT UPPER(TRIM(Requisition.CourseSection)), 'requisition',
                   SUM(RequisitionItems.Quantity)
            FROM RequisitionItems
            JOIN Requisition ON Requisition.RequisitionID = RequisitionItems.RequisitionID
            WHERE TRIM(COALESCE(Requisition.CourseSection, '')) <> ''
            GROUP BY 1

            UNION ALL
            SELECT UPPER(TRIM(yearAndSection)), 'reservation', COUNT(*)
            FROM Reservation
            WHERE TRIM(COALESCE(yearAndSection, '')) <> ''
            GROUP BY 1
        )
        GROUP BY section
        ORDER BY total DESC, section
        LIMIT ?
    """, (limit,))
    return cur.fetchall()


@app.route('/dashboard')
@isLogin
def dashboard():
    conn = sqlite3.connect(DB_PATH, timeout=5)
    conn.row_factory = sqlite3.Row
    
    cur = conn.cursor()

    cur.execute("""
        SELECT
            Borrower.BorrowerName,
            Borrower.SchoolID,
            COUNT(Log.LogID) AS TotalBorrowed
        FROM Log
        JOIN Borrower
            ON Log.SchoolID = Borrower.SchoolID
        GROUP BY Borrower.SchoolID
        ORDER BY TotalBorrowed DESC
        LIMIT 10
    """)

    top_borrowers = cur.fetchall()

    cur.execute("""
        SELECT
            Items.Type,
            COUNT(Log.ItemID) AS BorrowCount
        FROM Log
        JOIN Items
            ON Log.ItemID = Items.ItemID
        GROUP BY Items.Type
        ORDER BY BorrowCount DESC
        LIMIT 10
    """)

    top_items = cur.fetchall()

    top_sections = get_top_sections(cur, 10)

    overdue_total = 0
    if session.get('role') == 'superAdmin':
        overdue_total = sum(len(v) for v in collect_overdue(conn).values())
        conn.row_factory = sqlite3.Row

    cur.execute("""
    SELECT COUNT(*) AS Total
    FROM Borrower
""")
    Borrowers = cur.fetchone()

    cur.execute("""
        SELECT COUNT(*) AS Borrowings
        FROM Log
        WHERE DateReturned is NULL
    """)
    Borrowing = cur.fetchone()

    cur.execute("""
        SELECT COUNT(*) AS Return
        FROM Log
        WHERE DateReturned IS NOT NULL
    """)
    Returned = cur.fetchone()

    cur.execute("""
        SELECT COUNT(*) AS Item
        FROM Items
    """)
    Items = cur.fetchone()

    
    
    cur.execute("""
        SELECT COUNT(*) AS Available
        FROM Items WHERE Status = 'AVAILABLE'
    """)

    Available = cur.fetchone()

    cur.execute("""
            SELECT COUNT(*) AS BROKEN
            FROM Items WHERE Status = 'BROKEN'
        """)
    
    Broken = cur.fetchone()

    cur.execute("""
        SELECT COUNT(DISTINCT ID) AS RESERVED
        FROM Reservation
    """)
    Reserved = cur.fetchone()

    cur.execute("""
        SELECT COUNT(*) AS Req
        FROM Requisition 
    """)
    Req = cur.fetchone()

    conn.close()
    

    return render_template('dashboard.html', top_sections=top_sections, overdue_total=overdue_total, Req = Req, dateFiled = date.today().isoformat(), Reserved=Reserved, Broken = Broken,Items=Items,Available = Available , Returned=Returned, Borrower=Borrowers, ss=88, Borrowing = Borrowing, top_borrowers=top_borrowers, top_items=top_items)


@app.route('/documentation')
@isLogin
def documentation():
    return render_template('documentation.html')


@app.route('/analytics')
@isLogin
def analytics():

    conn = sqlite3.connect(DB_PATH, timeout=5)
    conn.row_factory = sqlite3.Row

    cur = conn.cursor()

    cur.execute("""
        SELECT
            Borrower.BorrowerName,
            Borrower.SchoolID,
            COUNT(Log.LogID) AS TotalBorrowed
        FROM Log
        JOIN Borrower
            ON Log.SchoolID = Borrower.SchoolID
        GROUP BY Borrower.SchoolID
        ORDER BY TotalBorrowed DESC
        LIMIT 10
    """)

    top_borrowers = cur.fetchall()

    cur.execute("""
        SELECT
            Items.Type,
            COUNT(Log.ItemID) AS BorrowCount
        FROM Log
        JOIN Items
            ON Log.ItemID = Items.ItemID
        GROUP BY Items.Type
        ORDER BY BorrowCount DESC
        LIMIT 10
    """)

    top_items = cur.fetchall()

    conn.close()

    return render_template(
        "analytics.html",
        top_borrowers=top_borrowers,
        top_items=top_items
    )


##RESERVATION



@app.route('/broken')
@isLogin
def broken():
    conn = sqlite3.connect(DB_PATH, timeout=5)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()

    # ---------- RESERVATION ----------
    cursor.execute("""
        SELECT
            Reservation.*,
            Items.Type AS ItemType
        FROM Reservation
        LEFT JOIN Items
            ON Reservation.ItemID = Items.ItemID
        ORDER BY
            Reservation.dateFiled DESC,
            Reservation.reservationID DESC
    """)
    rows = [dict(row) for row in cursor.fetchall()]
    
        # ---------- REQUISITION ----------
    cursor.execute("""
        SELECT * FROM Requisition
        ORDER BY DateBorrowed DESC, RequisitionID DESC
    """)
    requisition_data = [dict(r) for r in cursor.fetchall()]

    cursor.execute("SELECT * FROM RequisitionMembers ORDER BY MemberID")
    req_members = [dict(r) for r in cursor.fetchall()]

    cursor.execute("SELECT * FROM RequisitionItems ORDER BY ItemID")
    req_items = [dict(r) for r in cursor.fetchall()]

    cursor.execute("SELECT ReqItemID, Code FROM RequisitionItemCodes ORDER BY Code")
    req_codes = defaultdict(list)
    for r in cursor.fetchall():
        req_codes[r["ReqItemID"]].append(r["Code"])

    # ---------- BREAKAGE ----------
    cursor.execute("""
        SELECT * FROM BreakageReport
        ORDER BY date DESC, breakageID DESC
    """)
    breakage_data = [dict(r) for r in cursor.fetchall()]

    cursor.execute("SELECT * FROM BreakageMembers ORDER BY memberID")
    members = [dict(r) for r in cursor.fetchall()]

    cursor.execute("SELECT * FROM BreakageItems ORDER BY breakageItemID")
    items = [dict(r) for r in cursor.fetchall()]

    print("DB:", DB_PATH, "| breakage:", len(breakage_data), "| requisition:", len(requisition_data))

    conn.close()
    
    req_by_id = {}
    for req in requisition_data:
        req["members"] = []
        req["items"] = []
        req_by_id[req["RequisitionID"]] = req

    for m in req_members:
        if m["RequisitionID"] in req_by_id:
            req_by_id[m["RequisitionID"]]["members"].append(m)

    for i in req_items:
        i["codes"] = req_codes.get(i["ItemID"], [])
        if i["RequisitionID"] in req_by_id:
            req_by_id[i["RequisitionID"]]["items"].append(i)

    today = ph_today()

    # Requisition: returned / overdue / pending
    for req in requisition_data:
        due = parse_day(req.get("ExpectedReturnDate"))
        if (req.get("DateReturned") or "").strip():
            req["state"], req["daysOverdue"] = "returned", 0
        elif due and due < today:
            req["state"], req["daysOverdue"] = "overdue", (today - due).days
        else:
            req["state"], req["daysOverdue"] = "pending", 0

    # Attach members and items to their report
    by_id = {}
    for report in breakage_data:
        report["members"] = []
        report["items"] = []
        by_id[report["breakageID"]] = report

        # payment: paid / overdue / unpaid
        due = parse_day(report.get("expectedPayDate"))
        if report.get("paid"):
            report["payState"], report["daysOverdue"] = "paid", 0
        elif due and due < today:
            report["payState"], report["daysOverdue"] = "overdue", (today - due).days
        else:
            report["payState"], report["daysOverdue"] = "unpaid", 0

    for m in members:
        if m["breakageID"] in by_id:
            by_id[m["breakageID"]]["members"].append(m)

    for i in items:
        if i["breakageID"] in by_id:
            by_id[i["breakageID"]]["items"].append(i)

    # ---------- GROUP RESERVATIONS ----------
    grouped_data = {}

    for row in rows:

        group_id = row["ID"]

        if group_id not in grouped_data:
            grouped_data[group_id] = {
                "ID": group_id,
                "dateOfUse": row["dateOfUse"],
                "time": row["time"],
                "endTime": row["endTime"],
                "activity": row["activity"],
                "teacher": row["teacher"],
                "dateFiled": row["dateFiled"],
                "expectedReturn": row["expectedReturn"],
                "returnedAt": row["returnedAt"],
                "reservations": [],
                "materials": {},
            }

        group = grouped_data[group_id]
        group["reservations"].append(row)

        # quantity per material + its remarks
        name = row["ItemType"] or "Unknown"
        material = group["materials"].setdefault(name, {"name": name, "qty": 0, "remarks": ""})
        material["qty"] += 1
        if row["remarks"] and not material["remarks"]:
            material["remarks"] = row["remarks"]

    for group in grouped_data.values():
        group["materials"] = list(group["materials"].values())
        group["remarks"] = "; ".join(m["remarks"] for m in group["materials"] if m["remarks"])

        due = parse_day(group["expectedReturn"])
        if (group["returnedAt"] or "").strip():
            group["state"], group["daysOverdue"] = "returned", 0
        elif due and due < today:
            group["state"], group["daysOverdue"] = "overdue", (today - due).days
        else:
            group["state"], group["daysOverdue"] = "pending", 0

    data = list(grouped_data.values())

    return render_template(
    "broken.html",
    data=data,
    breakage_data=breakage_data,
    requisition_data=requisition_data
)


   



# ============================================================
# ITEMS
# ============================================================

@app.route('/brokenitems')
def getbroken():

    conn = sqlite3.connect(DB_PATH, timeout=5)
    conn.row_factory = sqlite3.Row

    cursor = conn.cursor()

    cursor.execute("""
        SELECT * FROM Items
        WHERE Status = 'BROKEN'
    """)

    rows = cursor.fetchall()

    conn.close()

    data = []

    for row in rows:

        remarks = row[5]

        if remarks is None:
            remarks = ""

        data.append({
            "ItemID": row[0],
            "Code": row[1],
            "Category": row[2],
            "Type": row[3],
            "Status": row[4],
            "Remarks": remarks
        })

    return jsonify(data)


@app.route('/returningItem')
def get_nearest_expiry():

    conn = sqlite3.connect(DB_PATH, timeout=5)
    conn.row_factory = sqlite3.Row

    cursor = conn.cursor()

    today = datetime.now().date()

    cursor.execute("""
        SELECT * FROM Items
        WHERE expiry_date >= ?
        ORDER BY expiry_date ASC
        LIMIT 1
    """, (today,))

    item = cursor.fetchone()

    conn.close()

    return item


@app.route('/test')
def test():

    return jsonify({
        "items": [
            {
                "ItemID": 1,
                "Code": "ET006",
                "Type": "Telescope",
                "Status": "Borrowed"
            },
            {
                "ItemID": 2,
                "Code": "ET007",
                "Type": "Laptop",
                "Status": "Available"
            },
            {
                "ItemID": 3,
                "Code": "ET008",
                "Type": "Projector",
                "Status": "Broken"
            }
        ]
    })


@app.route('/items')
def get_items():

    db_conn = sqlite3.connect(DB_PATH, timeout=5)
    cursor = db_conn.cursor()

    cursor.execute("SELECT * FROM Items")

    rows = cursor.fetchall()

    db_conn.close()

    data = []

    for row in rows:

        remarks = row[5]

        if remarks is None:
            remarks = ""

        data.append({
            "ItemID": row[0],
            "Code": row[1],
            "Category": row[2],
            "Type": row[3],
            "Status": row[4],
            "Remarks": remarks
        })

    return jsonify(data)


@app.route('/count')
def count():

    db_conn = sqlite3.connect(DB_PATH, timeout=5)

    type_ = ""

    cursor = db_conn.cursor()

    cursor.execute(
        "SELECT COUNT(*) FROM Items WHERE Type = ?",
        (type_,)
    )

    count = cursor.fetchone()[0] + 1

    db_conn.close()

    return jsonify({
        "count": count
    })


# ============================================================
# QR SCAN
# ============================================================

@app.route('/qrscan', methods=['POST'])
def qr_scan():

    data = request.get_json(silent=True) or {}
    # codes are matched ignoring case/spaces, so "et084 " finds ET084
    codes = [str(c).strip().upper() for c in data.get("codes", []) if str(c).strip()]

    if not codes:
        return jsonify({
            "items": [],
            "missing": []
        })

    placeholder = ','.join('?' * len(codes))

    db_conn = sqlite3.connect(DB_PATH, timeout=5)
    cursor = db_conn.cursor()

    cursor.execute(
        f"SELECT * FROM Items WHERE UPPER(TRIM(Code)) IN ({placeholder})",
        codes
    )

    rows = cursor.fetchall()

    db_conn.close()

    items = []
    found_codes = []

    for row in rows:

        items.append({
            "ItemID": row[0],
            "Code": row[1],
            "Category": row[2],
            "Type": row[3],
            "Status": row[4]
        })

        found_codes.append(str(row[1]).strip().upper())

    missing = [
        code for code in codes
        if code not in found_codes
    ]

    return jsonify({
        "items": items,
        "missing": missing
    })

# ============================================================
# BORROWING
# ============================================================



def resolve_borrower_id(cursor, studentid, name, role):
    """Students must have an ID. Teachers / others may not: reuse the borrower
    with the same name and role, otherwise make a short ID (TCH-0001, OTH-0001)."""
    studentid = (studentid or "").strip()
    if studentid:
        return studentid

    cursor.execute("""
        SELECT SchoolID FROM Borrower
        WHERE Role = ? AND LOWER(TRIM(BorrowerName)) = LOWER(TRIM(?))
        ORDER BY SchoolID LIMIT 1
    """, (role, name))
    row = cursor.fetchone()
    if row:
        return row[0]

    prefix = "TCH" if role == "Teacher" else "OTH"
    number = cursor.execute(
        "SELECT COUNT(*) FROM Borrower WHERE SchoolID LIKE ?", (prefix + "-%",)
    ).fetchone()[0] + 1
    while cursor.execute("SELECT 1 FROM Borrower WHERE SchoolID = ?",
                         (f"{prefix}-{number:04d}",)).fetchone():
        number += 1
    return f"{prefix}-{number:04d}"


def checkStudent(cursor, studentid, name, email, institute, contact, role="Student"):
    cursor.execute("""
        SELECT SchoolID
        FROM Borrower
        WHERE SchoolID = ?
    """, (studentid,))

    existing = cursor.fetchone()

    if not existing:
        cursor.execute("""
            INSERT INTO Borrower
            (SchoolID, BorrowerName, Email, Department, Contact, Role)
            VALUES (?, ?, ?, ?, ?, ?)
        """, (
            studentid,
            name,
            email,
            institute,
            contact,
            role
        ))
    else:
        # keep contact details current (name and ID are never rewritten here)
        cursor.execute("""
            UPDATE Borrower
            SET Email = ?, Department = ?, Contact = ?, Role = ?
            WHERE SchoolID = ?
        """, (email, institute, contact, role, studentid))

    return True


@app.route('/confirmborrow', methods=['POST'])
@isLogin
def confirm_borrow():
    data = request.get_json(silent=True) or {}

    def text(key):
        return (data.get(key) or "").strip()

    name = text('name')
    studentid = text('studentid')
    email = text('email')
    institute = text('institute')
    contact = text('contact')
    role = text('role') or "Student"
    dateB = text('dateB')
    dateR = text('dateR')
    items = data.get('items') or []
    approvedBy = text('approvedBy')
    remarks = text('remarks')

    courseSection = text('courseSection')
    experimentNo = text('experimentNo')
    groupNo = text('groupNo')
    title = text('title')
    groupLeader = text('groupLeader')
    notedBy = text('notedBy')
    receivedBy = text('receivedBy')
    issuedBy = text('issuedBy')
    members = [str(m).strip() for m in (data.get('members') or []) if str(m).strip()]

    # ---- validate ----
    if not name or not items:
        return jsonify(success=False, error="Missing borrower name or items."), 400
    if role not in BORROWER_ROLES:
        return jsonify(success=False, error="Please choose Student, Teacher or Others."), 400
    if role == "Student" and not studentid:
        return jsonify(success=False, error="A student ID is required for students."), 400
    if not valid_name(name):
        return jsonify(success=False, error=NAME_ERROR.format(label="Name")), 400
    if not valid_contact(contact):
        return jsonify(success=False, error=CONTACT_ERROR), 400
    for label, value in (("Approved by", approvedBy), ("Noted by", notedBy),
                         ("Received by", receivedBy), ("Issued by", issuedBy)):
        if value and not valid_name(value):
            return jsonify(success=False, error=NAME_ERROR.format(label=label)), 400

    day_b, day_r = parse_day(dateB), parse_day(dateR)
    if not day_b or not day_r:
        return jsonify(success=False, error="Please enter the date borrowed and the date of return."), 400
    if day_r < day_b:
        return jsonify(success=False, error="The return date cannot be before the date borrowed."), 400

    db_conn = sqlite3.connect(DB_PATH, timeout=10)

    try:
        cursor = db_conn.cursor()
        cursor.execute("BEGIN IMMEDIATE")

        # every unit must exist and still be available
        item_ids = []
        for item in items:
            row = cursor.execute(
                "SELECT ItemID, Code, Type, Status FROM Items WHERE ItemID = ?",
                (item.get('ItemID'),)).fetchone()
            if row is None:
                db_conn.rollback()
                return jsonify(success=False, error="One of the items was not found."), 400
            if (row[3] or "").strip().upper() != "AVAILABLE":
                db_conn.rollback()
                return jsonify(success=False, error=(
                    f"{row[2]} ({row[1]}) is not available "
                    f"(status: {(row[3] or 'unknown').title()}).")), 409
            item_ids.append(row[0])

        studentid = resolve_borrower_id(cursor, studentid, name, role)

        checkStudent(cursor, studentid, name, email, institute, contact, role)

        # one slip per transaction, same fields as the requisition slip
        cursor.execute("""
            INSERT INTO BorrowSlip
            (SchoolID, Role, CourseSection, ExperimentNo, GroupNo, Title, GroupLeader,
             DateBorrowed, ExpectedReturnDate, NotedBy, ReceivedBy, IssuedBy,
             ApprovedBy, Remarks)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (studentid, role, courseSection, experimentNo, groupNo, title, groupLeader,
              day_b.isoformat(), day_r.isoformat(), notedBy, receivedBy, issuedBy,
              approvedBy, remarks))
        slip_id = cursor.lastrowid

        cursor.executemany(
            "INSERT INTO BorrowSlipMembers (SlipID, MemberInfo) VALUES (?, ?)",
            [(slip_id, m) for m in members])

        # Save borrowed items
        for item_id in item_ids:
            cursor.execute("""
                INSERT INTO Log
                (SchoolID, ItemID, DateBorrowed, ExpectedReturnDate,
                 ApprovedBy, Remarks, SlipID)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            """, (
                studentid,
                item_id,
                day_b.isoformat(),
                day_r.isoformat(),
                approvedBy,
                remarks,
                slip_id
            ))

            cursor.execute("""
                UPDATE Items
                SET Status = ?
                WHERE ItemID = ?
            """, ("BORROWED", item_id))

        db_conn.commit()

        return jsonify({
            "success": True,
            "message": "Borrow confirmed",
            "borrowerID": studentid
        })

    except Exception:
        db_conn.rollback()
        app.logger.exception("Error confirming borrow")

        return jsonify({
            "success": False,
            "error": "Failed to confirm borrowing."
        }), 500

    finally:
        db_conn.close()



# ============================================================
# RETURNING
# ============================================================

@app.route('/returning')
@isLogin
def returning():

    is_superAdmin = session.get('role') == 'superAdmin'

    conn = sqlite3.connect(DB_PATH, timeout=5)
    conn.row_factory = sqlite3.Row

    cur = conn.cursor()

    query = """
    SELECT
        Log.LogID,
        Borrower.SchoolID,
        Borrower.BorrowerName,
        Borrower.Email,
        Borrower.Contact,
        Borrower.Department,
        Borrower.Role,
        Log.DateBorrowed,
        Log.ExpectedReturnDate,
        Log.DateReturned,
        Log.ApprovedBy,
        Log.ReturnStatus,
        Items.ItemID,
        Items.Code,
        Items.Category,
        Items.Type,
        Items.Status,
        BorrowSlip.CourseSection AS CourseSection
    FROM Log
    INNER JOIN Borrower
        ON Log.SchoolID = Borrower.SchoolID
    INNER JOIN Items
        ON Log.ItemID = Items.ItemID
    LEFT JOIN BorrowSlip
        ON Log.SlipID = BorrowSlip.SlipID

    ORDER BY Log.DateBorrowed
    DESC

"""

    cur.execute(query)

    rows = cur.fetchall()

    conn.close()

    grouped = {}
    today = datetime.now(ZoneInfo("Asia/Manila")).date()

    for row in rows:

        sid = row["LogID"]

        # Overdue is worked out from the due date, never stored on the item
        due = _parse_any_date(row["ExpectedReturnDate"])
        returned = bool((row["DateReturned"] or "").strip())
        days_over = (today - due).days if (due and not returned and due < today) else 0

        if sid not in grouped:

            grouped[sid] = {
                "LogID": sid,
                "SchoolID": row["SchoolID"],
                "BorrowerName": row["BorrowerName"],
                "Email": row["Email"],
                "Contact": row["Contact"],
                "Department": row["Department"],
                "Role": row["Role"] or "Student",
                "DateBorrowed": row["DateBorrowed"],
                "ExpectedReturnDate": row["ExpectedReturnDate"],
                "DateReturned": row["DateReturned"],
                "Items": [],
                "ApprovedBy": row["ApprovedBy"],
                "ReturnStatus": row["ReturnStatus"],
                "Overdue": days_over > 0,
                "DaysOverdue": days_over,
                "ItemCode": row["Code"],
                "ItemType": row["Type"],
                "CourseSection": row["CourseSection"] or ""
            }

        grouped[sid]["Items"].append(
            row["Type"]
        )

    records = list(grouped.values())

    for rec in records:
        returned = bool((rec["DateReturned"] or "").strip())
        rec["SortState"] = "overdue" if rec["Overdue"] else ("returned" if returned else "pending")
        d = _parse_any_date(rec["DateBorrowed"])
        rec["BorrowedOrd"] = d.toordinal() if d else 0
        d = _parse_any_date(rec["ExpectedReturnDate"])
        rec["DueOrd"] = d.toordinal() if d else 9999999      # no date -> last
        d = _parse_any_date(rec["DateReturned"])
        rec["ReturnedOrd"] = d.toordinal() if d else 0

    # Default order: overdue (most late first) -> not yet returned (soonest due
    # first) -> returned (latest return first)
    state_rank = {"overdue": 0, "pending": 1, "returned": 2}

    def default_key(rec):
        rank = state_rank[rec["SortState"]]
        if rank == 0:
            return (0, -rec["DaysOverdue"], rec["DueOrd"])
        if rank == 1:
            return (1, rec["DueOrd"], 0)
        return (2, -rec["ReturnedOrd"], -rec["LogID"])

    records.sort(key=default_key)

    return render_template(
        "returning.html",
        data=records,
        is_superAdmin=is_superAdmin
    )

# ---------- REMOVE RECORD ----------
@app.route("/api/<table>/<path:record_id>", methods=["DELETE"])
@isLogin
def remove_record(table, record_id):
    if session.get('role') != 'superAdmin':
        return jsonify(success=False, error="Only a superAdmin can remove records."), 403

    if table not in TABLES:
        return jsonify(success=False, error="Unknown table."), 400

    table_name, pk = TABLES[table]
    db = get_db()
    try:
        # Removing a log that was never returned: free the item again,
        # otherwise it would stay BORROWED forever.
        if table == "logs":
            log = db.execute(
                "SELECT ItemID, DateReturned FROM Log WHERE LogID = ?", (record_id,)
            ).fetchone()
            if log and not log["DateReturned"]:
                db.execute(
                    "UPDATE Items SET Status = 'AVAILABLE' "
                    "WHERE ItemID = ? AND Status = 'BORROWED'",
                    (log["ItemID"],),
                )

        cur = db.execute(f'DELETE FROM "{table_name}" WHERE "{pk}" = ?', (record_id,))
        db.commit()
    except sqlite3.IntegrityError:
        db.rollback()
        return jsonify(
            success=False,
            error="Can't delete: this record is still referenced by other records "
                  "(e.g. borrow logs or reservations). Remove those first.",
        ), 409

    if cur.rowcount == 0:
        db.rollback()
        return jsonify(success=False, error="Record not found."), 404
    return jsonify(success=True, deleted=record_id)


# ---------- RETURN ACTIONS (dropdown on returning page) ----------
def _today_ph():
    return datetime.now(ZoneInfo("Asia/Manila")).date().isoformat()


def _open_log(db, log_id):
    """Fetch a borrow log joined with its item + borrower."""
    return db.execute("""
        SELECT Log.LogID, Log.ItemID, Log.SchoolID, Log.DateReturned,
               Items.Code, Items.Type,
               Borrower.BorrowerName
        FROM Log
        JOIN Items    ON Log.ItemID   = Items.ItemID
        JOIN Borrower ON Log.SchoolID = Borrower.SchoolID
        WHERE Log.LogID = ?
    """, (log_id,)).fetchone()


@app.route("/api/logs/<int:log_id>/return", methods=["POST"])
@isLogin
def mark_log_returned(log_id):
    """Dropdown action 'Returned': item came back in good condition."""
    db = get_db()
    log = _open_log(db, log_id)
    if not log:
        return jsonify(success=False, error="Borrow record not found."), 404
    if log["DateReturned"]:
        return jsonify(success=False, error="This item is already marked as returned."), 409

    try:
        db.execute("""
            UPDATE Log
            SET DateReturned = ?, ReturnStatus = 'RETURNED', Remarks = 'Returned'
            WHERE LogID = ?
        """, (_today_ph(), log_id))
        # Only free the item if it is still BORROWED (never overwrite BROKEN/FORFIX)
        db.execute("""
            UPDATE Items SET Status = 'AVAILABLE'
            WHERE ItemID = ? AND Status = 'BORROWED'
        """, (log["ItemID"],))
        db.commit()
    except sqlite3.Error:
        db.rollback()
        app.logger.exception("Failed to mark log %s returned", log_id)
        return jsonify(success=False, error="Database error while saving the return."), 500

    return jsonify(success=True, status="RETURNED")


@app.route("/api/logs/<int:log_id>/breakage", methods=["POST"])
@isLogin
def mark_log_breakage(log_id):
    """Dropdown action 'Breakage report': item came back damaged.
    Closes the borrow log, files a BreakageReport and flags the item BROKEN."""
    data = request.get_json(silent=True) or {}
    subject    = (data.get("subject") or "").strip()
    instructor = (data.get("instructor") or "").strip()
    remarks    = (data.get("remarks") or "").strip()
    pay_day    = parse_day(data.get("expectedPayDate"))
    course     = (data.get("courseSection") or "").strip()[:80]

    if not subject or not instructor:
        return jsonify(success=False, error="Subject and instructor are required."), 400
    if not valid_name(instructor):
        return jsonify(success=False, error=NAME_ERROR.format(label="Instructor")), 400
    if pay_day is None:
        return jsonify(success=False, error="Please enter the expected date to pay."), 400
    try:
        unit_cost = float(data.get("unitCost") or 0)
    except (ValueError, TypeError):
        return jsonify(success=False, error="Please enter a valid unit cost."), 400
    if unit_cost < 0:
        return jsonify(success=False, error="Unit cost cannot be negative."), 400

    db = get_db()
    log = _open_log(db, log_id)
    if not log:
        return jsonify(success=False, error="Borrow record not found."), 404
    if log["DateReturned"]:
        return jsonify(success=False, error="This item is already marked as returned."), 409

    today = _today_ph()
    code = (log["Code"] or "").strip().upper()
    if not course:   # not typed: use the course/section on the borrow slip, if there is one
        slip = db.execute("""SELECT BorrowSlip.CourseSection FROM Log
                             JOIN BorrowSlip ON Log.SlipID = BorrowSlip.SlipID
                             WHERE Log.LogID = ?""", (log_id,)).fetchone()
        course = ((slip[0] if slip else "") or "").strip()
    try:
        cur = db.execute("""
            INSERT INTO BreakageReport (
                subject, groupNo, schedule, instructor, courseSection,
                date, preparedBy, groupLeader, totalAmount, expectedPayDate
            ) VALUES (?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?)
        """, (subject, instructor, course or None, today, session.get("username"),
              log["BorrowerName"], round(unit_cost, 2), pay_day.isoformat()))
        breakage_id = cur.lastrowid

        db.execute(
            "INSERT INTO BreakageMembers (breakageID, memberDetails) VALUES (?, ?)",
            (breakage_id, f'{log["BorrowerName"]} ({log["SchoolID"]})'))
        borrower_line = f'{log["BorrowerName"]} ({log["SchoolID"]})'.lower()
        for m in clean_members(data.get("members")):          # optional: other students involved
            if m.lower() != borrower_line:
                db.execute("INSERT INTO BreakageMembers (breakageID, memberDetails) VALUES (?, ?)",
                           (breakage_id, m))

        db.execute("""
            INSERT INTO BreakageItems
                (breakageID, item, description, itemCode, remarks, unitCost)
            VALUES (?, ?, ?, ?, ?, ?)
        """, (breakage_id, log["Type"], "", code, remarks, unit_cost))

        db.execute("""
            UPDATE Items SET Status = 'BROKEN'
            WHERE ItemID = ?
        """, (log["ItemID"],))

        db.execute("""
            UPDATE Log
            SET DateReturned = ?, ReturnStatus = 'BROKEN',
                BreakageID = ?, Remarks = 'Returned - broken'
            WHERE LogID = ?
        """, (today, breakage_id, log_id))
        db.commit()
    except sqlite3.Error:
        db.rollback()
        app.logger.exception("Failed to file breakage for log %s", log_id)
        return jsonify(success=False, error="Database error while saving the breakage report."), 500

    return jsonify(success=True, status="BROKEN", breakageID=breakage_id)


# ---------- MATERIAL STOCK + WHO HAS IT (reservation form / borrow page) ----------
def _parse_any_date(text):
    """Log dates are stored as either YYYY-MM-DD or MM/DD/YYYY."""
    text = (text or "").strip()
    for fmt in ("%Y-%m-%d", "%m/%d/%Y", "%d/%m/%Y"):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    return None


@app.route("/api/materialStock")
@isLogin
def material_stock():
    """Counts per status for one material (Items.Type). When nothing is
    AVAILABLE, also lists every unreturned borrow of that material
    (with overdue info) so staff can see who has it."""
    name = (request.args.get("name") or "").strip()
    if not name:
        return jsonify(success=False, error="Missing material name."), 400

    db = get_db()
    row = db.execute("""
        SELECT COUNT(*) AS total,
               COALESCE(SUM(UPPER(TRIM(Status)) = 'AVAILABLE'), 0) AS available,
               COALESCE(SUM(UPPER(TRIM(Status)) = 'BROKEN'),    0) AS broken,
               COALESCE(SUM(UPPER(TRIM(Status)) = 'BORROWED'),  0) AS borrowed,
               MIN(TRIM(Type)) AS name
        FROM Items
        WHERE UPPER(TRIM(Type)) = UPPER(?)
    """, (name,)).fetchone()

    if not row["total"]:
        return jsonify(success=True, found=False, name=name)

    total, available = row["total"], row["available"]
    broken, borrowed = row["broken"], row["borrowed"]
    result = {
        "success": True, "found": True, "name": row["name"],
        "total": total, "available": available, "broken": broken,
        "borrowed": borrowed,
        "other": total - available - broken,          # borrowed + for repair etc.
        "outstanding": [],
    }

    if available == 0:
        today = datetime.now(ZoneInfo("Asia/Manila")).date()
        logs = db.execute("""
            SELECT Log.LogID, Log.DateBorrowed, Log.ExpectedReturnDate, Log.ApprovedBy,
                   Items.Code,
                   Borrower.SchoolID, Borrower.BorrowerName, Borrower.Contact,
                   Borrower.Email, Borrower.Department
            FROM Log
            JOIN Items    ON Log.ItemID   = Items.ItemID
            JOIN Borrower ON Log.SchoolID = Borrower.SchoolID
            WHERE UPPER(TRIM(Items.Type)) = UPPER(?)
              AND (Log.DateReturned IS NULL OR TRIM(Log.DateReturned) = '')
        """, (name,)).fetchall()

        for r in logs:
            due = _parse_any_date(r["ExpectedReturnDate"])
            days_over = (today - due).days if due and due < today else 0
            result["outstanding"].append({
                "logID": r["LogID"],
                "borrowerName": r["BorrowerName"],
                "schoolID": r["SchoolID"],
                "contact": r["Contact"],
                "email": r["Email"],
                "department": r["Department"],
                "itemCode": r["Code"],
                "dateBorrowed": r["DateBorrowed"],
                "dueDate": r["ExpectedReturnDate"],
                "approvedBy": r["ApprovedBy"],
                "overdue": days_over > 0,
                "daysOverdue": days_over,
                "_sort": due.toordinal() if due else 10**9,
            })
        # overdue first (earliest due date first)
        result["outstanding"].sort(key=lambda x: x["_sort"])
        for x in result["outstanding"]:
            x.pop("_sort")

    return jsonify(result)

# Always answer /api/ errors with JSON (never an HTML error page)
@app.errorhandler(404)
@app.errorhandler(405)
@app.errorhandler(500)
def json_errors(e):
    code = getattr(e, "code", 500)
    return jsonify(success=False, error=f"Server error {code}: {getattr(e, 'description', str(e))}"), code


@app.route('/confirmreturn', methods=['POST'])
@isLogin
def confirm_return():
    """Scanned codes -> the open borrow records they belong to (nothing is saved yet)."""
    data = request.get_json(silent=True) or {}
    qrcodes = [str(c).strip().upper() for c in data.get('codes', []) if str(c).strip()]

    if not qrcodes:
        return jsonify({"items": [], "missing": []})

    placeholder = ','.join('?' * len(qrcodes))

    conn = sqlite3.connect(DB_PATH, timeout=5)
    conn.row_factory = sqlite3.Row

    cur = conn.cursor()

    query = f"""
        SELECT
            Items.ItemID,
            Items.Code,
            Items.Type,
            Borrower.BorrowerName,
            Borrower.SchoolID,
            Borrower.Email,
            Borrower.Department,
            Borrower.Contact,
            Borrower.Role,
            Log.LogID,
            Log.DateBorrowed,
            Log.ExpectedReturnDate
        FROM Log

        INNER JOIN Items
            ON Log.ItemID = Items.ItemID

        INNER JOIN Borrower
            ON Log.SchoolID = Borrower.SchoolID

        WHERE UPPER(TRIM(Items.Code)) IN ({placeholder})
        AND (Log.DateReturned IS NULL OR TRIM(Log.DateReturned) = '')
        ORDER BY Log.LogID DESC
    """

    cur.execute(query, qrcodes)

    rows = cur.fetchall()

    conn.close()

    data = []
    seen = set()

    for row in rows:
        code = (row["Code"] or "").strip().upper()
        if code in seen:          # one open record per unit (the latest)
            continue
        seen.add(code)

        data.append({
            "ItemID": row["ItemID"],
            "Code": row["Code"],
            "Type": row["Type"],
            "BorrowerName": row["BorrowerName"],
            "SchoolID": row["SchoolID"],
            "Email": row["Email"],
            "Department": row["Department"],
            "Contact": row["Contact"],
            "Role": row["Role"] or "Student",
            "DateBorrowed": row["DateBorrowed"],
            "ExpectedReturnDate": row["ExpectedReturnDate"],
        })

    return jsonify({
        "items": data,
        "missing": [c for c in qrcodes if c not in seen]
    })

@app.route('/updatereturn', methods=['POST'])
@isLogin
def update_return():
    """Confirm Return for the scanned items (good condition)."""
    data = request.get_json(silent=True) or {}
    items = data.get('items') or []

    if not items:
        return jsonify(success=False, message="Scan at least one item first."), 400

    conn = sqlite3.connect(DB_PATH, timeout=5)
    cur = conn.cursor()
    today = _today_ph()
    returned = 0

    try:
        for item in items:
            # close the open borrow record of this unit
            cur.execute("""
                UPDATE Log
                SET DateReturned = ?, ReturnStatus = 'RETURNED'
                WHERE ItemID = ?
                AND (DateReturned IS NULL OR TRIM(DateReturned) = '')
            """, (today, item['ItemID']))

            if cur.rowcount:
                returned += 1
                # only free the unit if it is still BORROWED (never overwrite BROKEN/FORFIX)
                cur.execute("""
                    UPDATE Items SET Status = 'AVAILABLE'
                    WHERE ItemID = ? AND UPPER(TRIM(Status)) = 'BORROWED'
                """, (item['ItemID'],))

        conn.commit()
    except (sqlite3.Error, KeyError):
        conn.rollback()
        app.logger.exception("Failed to confirm return")
        return jsonify(success=False, message="Database error while saving the return."), 500
    finally:
        conn.close()

    return jsonify({
        "success": True,
        "message": f"{returned} item{'' if returned == 1 else 's'} returned successfully."
    })


@app.route('/manualReturn', methods=['POST'])
@isLogin
def manualReturn():

    data = request.get_json(silent=True) or {}

    school_id = (data.get('studentId') or '').strip()
    code = (data.get('code') or '').strip().upper()

    if not school_id or not code:
        return jsonify(success=False, message="Enter both the item code and the student ID."), 400

    conn = sqlite3.connect(DB_PATH, timeout=5)
    cur = conn.cursor()

    # FIND ITEM USING CODE
    cur.execute("""
        SELECT ItemID, Type
        FROM Items
        WHERE UPPER(TRIM(Code)) = ?
    """, (code,))

    item = cur.fetchone()

    if not item:

        conn.close()

        return jsonify({
            "success": False,
            "message": "Item code not found."
        })

    item_id, item_name = item

    # CHECK ACTIVE BORROW RECORD
    cur.execute("""
        SELECT LogID
        FROM Log
        WHERE SchoolID = ?
        AND ItemID = ?
        AND (DateReturned IS NULL OR TRIM(DateReturned) = '')
        ORDER BY LogID DESC
    """, (
        school_id,
        item_id
    ))

    log = cur.fetchone()

    if not log:

        conn.close()

        return jsonify({
            "success": False,
            "message": "No active borrowing record found."
        })

    # ISO date, Philippine time (the old dd/mm/yyyy text was ambiguous)
    today = _today_ph()

    # UPDATE LOG
    cur.execute("""
        UPDATE Log
        SET DateReturned = ?, ReturnStatus = 'RETURNED'
        WHERE LogID = ?
    """, (
        today,
        log[0]
    ))

    # UPDATE ITEM STATUS (never overwrite BROKEN / FORFIX)
    cur.execute("""
        UPDATE Items
        SET Status = 'AVAILABLE'
        WHERE ItemID = ? AND UPPER(TRIM(Status)) = 'BORROWED'
    """, (item_id,))

    conn.commit()
    conn.close()

    return jsonify({
        "success": True,
        "message": "Item successfully returned.",
        "item": item_name
    })


# ============================================================
# PHOTOS
# ============================================================

@app.route("/savephotos", methods=["POST"])
def savephotos():

    data = request.get_json()

    images = data["images"]

    folder = BASE_DIR / "static" / "photos" / "borrow"

    os.makedirs(folder, exist_ok=True)

    for i, image in enumerate(images):

        image = image.split(",")[1]

        image_bytes = base64.b64decode(image)

        filename = (
            f"{datetime.now().strftime('%Y%m%d_%H%M%S')}"
            f"_{i+1}.jpg"
        )

        with open(folder / filename, "wb") as f:
            f.write(image_bytes)

    return jsonify({
        "message": "Photos saved successfully!"
    })


# ============================================================
# USER MANAGEMENT
# ============================================================

def username_taken(cursor, name, exclude_id=None):
    """Usernames are unique, ignoring capital letters and surrounding spaces."""
    sql = "SELECT 1 FROM Users WHERE LOWER(TRIM(Name)) = LOWER(TRIM(?))"
    params = [name]
    if exclude_id is not None:
        sql += " AND userId <> ?"
        params.append(exclude_id)
    return cursor.execute(sql, params).fetchone() is not None


@app.route("/createUser", methods=["POST"])
def createUser():

    data = request.get_json(silent=True) or {}

    name = (data.get("name") or "").strip()
    password = data.get("password") or ""

    if not name or not password:

        return jsonify({
            "success": False,
            "message": "Please fill in all fields."
        })

    if not valid_name(name):
        return jsonify({
            "success": False,
            "message": NAME_ERROR.format(label="Name")
        })

    if (len(password) < 8
            or not re.search(r"[A-Z]", password)
            or not re.search(r"[^A-Za-z0-9]", password)):
        return jsonify({
            "success": False,
            "message": "Password must be at least 8 characters with a capital letter and a special character."
        })

    hashed_password = generate_password_hash(password)

    conn = sqlite3.connect(DB_PATH, timeout=5)
    cur = conn.cursor()

    try:

        if username_taken(cur, name):
            return jsonify({
                "success": False,
                "message": f'The username "{name}" is already taken. Please choose a different one.'
            })

        cur.execute("""
            INSERT INTO Users (Name, Password, Status, verified)
            VALUES (?, ?, ?, ?)
        """, (
            name,
            hashed_password,
            "Admin",
            0
        ))

        conn.commit()

        time = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

        with open("AccountLog.txt", "a") as file:

                file.write(
                    f"[{time}] user: {name} was created \n"
                )

        return jsonify({
            "success": True,
            "message": "Account created. A superAdmin must verify it before you can log in."
        })

    except sqlite3.IntegrityError:
        # two people registering the same name at the same moment
        return jsonify({
            "success": False,
            "message": f'The username "{name}" is already taken. Please choose a different one.'
        })

    except sqlite3.Error as e:

        return jsonify({
            "success": False,
            "message": "Error creating user."
        })

    finally:

        conn.close()

##fast borrow
@app.route("/get_student/<student_id>")
@isLogin
def get_student(student_id):

    conn = sqlite3.connect(DB_PATH, timeout=5)
    cur = conn.cursor()

    cur.execute(
        """
        SELECT
            SchoolID,
            BorrowerName,
            Email,
            Department,
            Contact,
            Role
        FROM Borrower
        WHERE SchoolID = ?
        """,
        (student_id,)
    )

    student = cur.fetchone()

    conn.close()

    if student:

        return jsonify({
            "success": True,
            "studentID": student[0],
            "name": student[1],
            "email": student[2],
            "department": student[3],
            "contact": student[4],
            "role": student[5] or "Student",
            "approvedBy": session.get("username")
        })

    return jsonify({
        "success": False
    })


@app.route("/manageAccount")
def manageAccount():

    conn = sqlite3.connect(DB_PATH, timeout=5)
    cur = conn.cursor()

    cur.execute(
        "SELECT UserID, Name, Status FROM Users"
    )

    users = cur.fetchall()

    conn.close()

    return jsonify({
        "success": True,
        "users": [
            {
                "UserID": u[0],
                "Name": u[1],
                "Status": u[2]
            }
            for u in users
        ]
    })


@app.route("/get_user/<int:userID>")
def get_user(userID):

    conn = sqlite3.connect(DB_PATH, timeout=5)
    cur = conn.cursor()

    cur.execute("""
        SELECT UserID, Name, Status
        FROM Users
        WHERE UserID = ?
    """, (userID,))

    user = cur.fetchone()

    conn.close()

    if user:

        return jsonify({
            "success": True,
            "userID": user[0],
            "name": user[1],
            "status": user[2]
        })

    return jsonify({
        "success": False
    })

@app.route("/update_user/<int:userID>", methods=["POST"])
def update_user(userID):

    data = request.get_json(silent=True) or {}

    conn = sqlite3.connect(DB_PATH, timeout=5)
    cur = conn.cursor()

    new_name = (data.get("name") or "").strip()
    current = cur.execute("SELECT Name FROM Users WHERE UserID = ?", (userID,)).fetchone()

    # only check the name when it is being changed (old accounts may contain digits)
    if current and new_name != current[0]:
        if not valid_name(new_name):
            conn.close()
            return jsonify({"success": False, "message": NAME_ERROR.format(label="Name")})
        if username_taken(cur, new_name, exclude_id=userID):
            conn.close()
            return jsonify({
                "success": False,
                "message": f'The username "{new_name}" is already taken.'
            })
    data["name"] = new_name

    if data.get("password"):

        hashed_password = generate_password_hash(data["password"])

        cur.execute(
            """
            UPDATE Users
            SET Name = ?, Password = ?, Status = ?
            WHERE UserID = ?
            """,
            (
                data["name"],
                hashed_password,
                data["status"],
                userID
            )
        )
        time = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        
        with open("AccountLog.txt", "a") as file:
        
                file.write(
                    f"[{time}] {data['name']} Account Details Updated\n"
                )

    else:

        cur.execute(
            """
            UPDATE Users
            SET Name = ?, Status = ?
            WHERE UserID = ?
            """,
            (
                data["name"],
                data["status"],
                userID
            )
        )
        time = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

        with open("AccountLog.txt", "a") as file:
                           
             file.write(f"[{time}] {data['name']} Account Details Updated\n")

    conn.commit()
    conn.close()

    return jsonify({
        "success": True
    })


# Delete User

@app.route("/deleteUser/<int:userID>", methods=["POST"])
def deleteUser(userID):

    conn = sqlite3.connect(DB_PATH, timeout=5)
    cur = conn.cursor()

    # Get the user's name before deleting
    cur.execute("""
        SELECT Name
        FROM Users
        WHERE UserID = ?
    """, (userID,))

    user = cur.fetchone()

    if not user:

        conn.close()

        return jsonify({
            "success": False,
            "message": "User not found"
        })

    username = user[0]

    # Delete user
    cur.execute("""
        DELETE FROM Users
        WHERE UserID = ?
    """, (userID,))

    conn.commit()
    conn.close()

    # Write deletion to log
    time = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    with open("AccountLog.txt", "a") as file:

        file.write(
            f"[{time}] UserID {userID} ({username}) was deleted\n"
        )

    return jsonify({
        "success": True,
        "message": "User successfully deleted"
    })


## RESERVATION


# ------------------------------------------------------------
# RESERVATION CONFLICT DETECTION
#
# Two bookings of the same unit conflict when their time windows overlap:
#       new_start < existing_end  AND  new_end > existing_start
# (half-open windows: 08:00-10:00 and 10:00-12:00 do NOT conflict).
# Times are stored as text in mixed formats ("08:00", "08:00 AM"), so the
# comparison is done in Python on minutes-since-midnight, not in SQL.
# Rows with no endTime (old data) are treated as lasting DEFAULT_DURATION_MIN.
# ------------------------------------------------------------
DEFAULT_DURATION_MIN = 180


def parse_clock(value):
    """'08:00', '8:00', '08:00 AM', '01:30 PM', '13:30:00' -> minutes since midnight."""
    text = (value or "").strip().upper()
    for fmt in ("%H:%M", "%H:%M:%S", "%I:%M %p", "%I:%M%p", "%I:%M:%S %p"):
        try:
            t = datetime.strptime(text, fmt)
            return t.hour * 60 + t.minute
        except ValueError:
            continue
    return None


def format_clock(minutes):
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def parse_day(value):
    """'2026-10-28' or '10/28/2026' -> date (None if it can't be read)."""
    text = (value or "").strip()
    for fmt in ("%Y-%m-%d", "%m/%d/%Y"):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    return None


def booking_window(start_text, end_text):
    """(start, end) in minutes for a stored reservation row, or None if unreadable."""
    start = parse_clock(start_text)
    if start is None:
        return None
    end = parse_clock(end_text)
    if end is None or end <= start:
        end = start + DEFAULT_DURATION_MIN
    return start, end


def current_holders(cursor, ids):
    """ItemID -> who has the unit right now (open borrow record, or an open
    requisition slip) and when it is due back. Dates are the raw stored text."""
    holders = {}
    if not ids:
        return holders
    marks = ",".join("?" * len(ids))

    cursor.execute(f"""
        SELECT Log.ItemID, Items.Code, Log.ExpectedReturnDate,
               Borrower.BorrowerName, Borrower.SchoolID
        FROM Log
        JOIN Items    ON Log.ItemID   = Items.ItemID
        JOIN Borrower ON Log.SchoolID = Borrower.SchoolID
        WHERE Log.ItemID IN ({marks})
          AND (Log.DateReturned IS NULL OR TRIM(Log.DateReturned) = '')
        ORDER BY Log.LogID
    """, list(ids))
    for item_id, code, due, name, school_id in cursor.fetchall():
        holders[item_id] = {"source": "Borrowed", "who": name, "schoolID": school_id,
                            "itemCode": code, "due": due}

    cursor.execute(f"""
        SELECT Items.ItemID, Items.Code, Requisition.ExpectedReturnDate,
               Requisition.GroupLeader, Requisition.CourseSection
        FROM RequisitionItemCodes c
        JOIN RequisitionItems ri ON ri.ItemID = c.ReqItemID
        JOIN Requisition         ON Requisition.RequisitionID = ri.RequisitionID
        JOIN Items               ON UPPER(TRIM(Items.Code)) = UPPER(TRIM(c.Code))
        WHERE Items.ItemID IN ({marks})
          AND (Requisition.DateReturned IS NULL OR TRIM(Requisition.DateReturned) = '')
        ORDER BY Requisition.RequisitionID
    """, list(ids))
    for item_id, code, due, leader, section in cursor.fetchall():
        holders.setdefault(item_id, {"source": "Requisition",
                                     "who": leader or section or "Requisition slip",
                                     "schoolID": "", "itemCode": code, "due": due})
    return holders


def reservation_blocker(r, day, today, start, end):
    """Does reservation row `r` keep its unit away from the requested day/time?
    Returns a blocker dict or None.

    A reservation holds the unit from its date of use until its expected return.
    Same-day reservations only block their own time window; longer ones block
    from their start time on the first day, all day in between, and until their
    end time on the last day. Not returned after the expected date = overdue,
    so nobody can be promised that unit."""
    first = parse_day(r["dateOfUse"])
    if first is None:
        return None
    explicit = parse_day(r["expectedReturn"])
    last = explicit if explicit and explicit >= first else first

    if day > last:
        if explicit and last < today:
            return {"kind": "Reserved", "who": r["teacher"] or "Reserved", "overdue": True,
                    "daysOverdue": (today - last).days, "expectedReturn": None,
                    "dueText": last.isoformat()}
        return None
    if day < first:
        return None

    window = booking_window(r["time"], r["endTime"]) or (0, 24 * 60)
    if first == last:
        win = window
    elif day == first:
        win = (window[0], 24 * 60)
    elif day == last:
        win = (0, window[1])
    else:
        win = (0, 24 * 60)

    if win[0] < end and win[1] > start:
        return {"kind": "Reserved", "who": r["teacher"] or "Reserved", "overdue": False,
                "expectedReturn": last.isoformat(),
                "from": format_clock(win[0]), "to": format_clock(min(win[1], 24 * 60 - 1)),
                "activity": r["activity"] or ""}
    return None


def unit_blocker(item_id, code, status, day, today, start, end, holder, reservations):
    """None when the unit is free for that day and time, else why it is not."""
    status = (status or "").strip().upper()

    # 1) out and already late: nobody knows when it comes back
    if holder:
        due = parse_day(holder["due"])
        if due and due < today:
            return {"code": code, "kind": holder["source"], "who": holder["who"],
                    "overdue": True, "daysOverdue": (today - due).days,
                    "expectedReturn": None, "dueText": holder["due"]}

    # 2) out and expected back on/after that day
    if status == "BORROWED":
        due = parse_day(holder["due"]) if holder else None
        if not (due and due < day):
            return {"code": code, "kind": holder["source"] if holder else "Borrowed",
                    "who": holder["who"] if holder else "Unknown",
                    "overdue": False, "expectedReturn": due.isoformat() if due else None}

    # 3) broken, for repair, or any other non-available status
    elif status != "AVAILABLE":
        return {"code": code, "kind": status.title() or "Unavailable", "who": "",
                "overdue": False, "expectedReturn": None}

    # 4) reserved by someone else for an overlapping time
    for r in reservations.get(item_id, []):
        found = reservation_blocker(r, day, today, start, end)
        if found:
            found["code"] = code
            return found
    return None


def plan_reservation(cursor, names, date_of_use, start, end):
    """Pick a free unit for every requested name.

    Returns (item_ids, problems). problems is empty when everything fits;
    otherwise one dict per item name that cannot be fully covered, including
    who holds the units and when they are expected back (so the custodian can
    tell the student the date it will be available).
    """
    chosen = []
    problems = []
    wanted = {}                                   # name -> how many units

    for raw in names:
        key = raw.strip().upper()
        wanted.setdefault(key, [raw.strip(), 0])[1] += 1

    day = parse_day(date_of_use)
    today = ph_today()

    for key, (display, qty) in wanted.items():
        cursor.execute("""
            SELECT ItemID, Code, Status FROM Items
            WHERE UPPER(TRIM(Type)) = ? ORDER BY ItemID
        """, (key,))
        units = cursor.fetchall()

        if not units:
            problems.append({"item": display, "requested": qty, "free": 0,
                             "booked": [], "blockers": [], "nextAvailable": None,
                             "message": f"Item '{display}' was not found."})
            continue

        ids = [u[0] for u in units]
        marks = ",".join("?" * len(ids))

        # every reservation of these units that has not been returned yet
        cursor.execute(f"""
            SELECT ItemID, dateOfUse, time, endTime, teacher, activity, expectedReturn
            FROM Reservation
            WHERE ItemID IN ({marks})
              AND (returnedAt IS NULL OR TRIM(returnedAt) = '')
        """, ids)
        reservations = {}
        for row in cursor.fetchall():
            reservations.setdefault(row[0], []).append({
                "dateOfUse": row[1], "time": row[2], "endTime": row[3],
                "teacher": row[4], "activity": row[5], "expectedReturn": row[6]})

        holders = current_holders(cursor, ids)

        free = []
        blockers = []
        for item_id, code, status in units:
            if item_id in chosen:
                continue
            blocker = unit_blocker(item_id, code, status, day, today, start, end,
                                   holders.get(item_id), reservations)
            if blocker is None:
                free.append(item_id)
            else:
                blockers.append(blocker)

        if len(free) < qty:
            booked = [{"from": b["from"], "to": b["to"], "teacher": b["who"],
                       "activity": b.get("activity", "")}
                      for b in blockers if b.get("from")]
            overdue_hit = [b for b in blockers if b.get("overdue")]

            if booked:
                who = "; ".join(
                    f"{b['from']}-{b['to']} ({b['teacher'] or 'reserved'})" for b in booked[:4])
                message = (f"Only {len(free)} of '{display}' free on {date_of_use} "
                           f"{format_clock(start)}-{format_clock(min(end, 24 * 60 - 1))} "
                           f"(need {qty}). Already booked: {who}.")
            else:
                message = (f"Not enough '{display}' on {date_of_use}: "
                           f"{len(free)} available, {qty} needed.")

            if overdue_hit:
                overdue_hit.sort(key=lambda o: -o["daysOverdue"])
                who = "; ".join(
                    f"{o['who']} - due {o.get('dueText', '')}, "
                    f"{o['daysOverdue']} day{'' if o['daysOverdue'] == 1 else 's'} overdue"
                    for o in overdue_hit[:3])
                more = len(overdue_hit) - 3
                message += (f" {len(overdue_hit)} unit{'' if len(overdue_hit) == 1 else 's'} "
                            f"overdue and not yet returned: {who}"
                            f"{f' (+{more} more)' if more > 0 else ''}.")

            # earliest date by which enough units are expected back
            dates = sorted(b["expectedReturn"] for b in blockers if b.get("expectedReturn"))
            need = qty - len(free)
            next_available = dates[need - 1] if len(dates) >= need else None
            if next_available:
                message += f" Expected return: {next_available} (earliest date it will be available)."
            elif blockers:
                message += " No confirmed return date yet."

            blockers.sort(key=lambda b: (b.get("expectedReturn") is None,
                                         b.get("expectedReturn") or "", b["code"]))
            problems.append({"item": display, "requested": qty, "free": len(free),
                             "booked": booked, "overdue": overdue_hit,
                             "blockers": blockers[:15], "blockerCount": len(blockers),
                             "nextAvailable": next_available, "message": message})
            continue

        chosen.extend(free[:qty])

    return chosen, problems


def read_reservation_times(time_text, end_text):
    """-> (start, end, error). A blank end time falls back to the default duration."""
    start = parse_clock(time_text)
    if start is None:
        return None, None, "Please enter a valid start time."
    if (end_text or "").strip():
        end = parse_clock(end_text)
        if end is None:
            return None, None, "Please enter a valid end time."
        if end <= start:
            return None, None, "End time must be after the start time."
    else:
        end = min(start + DEFAULT_DURATION_MIN, 24 * 60 - 1)
    return start, end, None


def read_reservation_items(names, qtys, remarks_list):
    """Rows of the form (item[], qty[], itemRemarks[]) -> (one name per unit,
    {NAME: remarks}, error)."""
    expanded = []
    remarks = {}
    for i, raw in enumerate(names):
        name = (raw or "").strip()
        if not name:
            continue
        q_text = (qtys[i] if i < len(qtys) else "1") or "1"
        try:
            qty = int(str(q_text).strip())
        except ValueError:
            return None, None, f"Please enter a whole-number quantity for '{name}'."
        if qty < 1 or qty > 500:
            return None, None, f"Quantity for '{name}' must be between 1 and 500."
        expanded.extend([name] * qty)

        note = ((remarks_list[i] if i < len(remarks_list) else "") or "").strip()
        if note:
            notes = remarks.setdefault(name.upper(), [])
            if note not in notes:
                notes.append(note)
    return expanded, {k: "; ".join(v) for k, v in remarks.items()}, None


@app.route("/checkReservationConflict")
@isLogin
def check_reservation_conflict():
    """Live check used by the reservation form (nothing is saved)."""
    date_of_use = request.args.get("dateOfUse", "").strip()
    time_text = request.args.get("time", "").strip()

    names, _, error = read_reservation_items(
        request.args.getlist("item"), request.args.getlist("qty"), [])
    if error:
        return jsonify(ok=False, problems=[{"item": "", "message": error}])

    if not names or not date_of_use or not time_text:
        return jsonify(ok=True, problems=[])      # nothing to check yet

    start, end, error = read_reservation_times(time_text, request.args.get("endTime"))
    if error:
        return jsonify(ok=False, problems=[{"item": "", "message": error}])

    day = parse_day(date_of_use)
    if day is None:
        return jsonify(ok=False, problems=[{"item": "", "message": "Please enter a valid date."}])
    if day < date.today():
        return jsonify(ok=False, problems=[{"item": "", "message": "The date of activity is in the past."}])

    conn = sqlite3.connect(DB_PATH, timeout=5)
    try:
        _, problems = plan_reservation(conn.cursor(), names, date_of_use, start, end)
    finally:
        conn.close()

    return jsonify(ok=not problems, problems=problems)


@app.route("/saveReservation", methods=["POST"])
@isLogin
def saveReservation():
    conn = sqlite3.connect(DB_PATH, timeout=5)
    cursor = conn.cursor()

    try:
        schoolID = request.form.get("SchoolID", "").strip()
        activity = request.form.get("activity", "").strip()
        objective = request.form.get("objective", "").strip()
        teacher = request.form.get("teacher", "").strip()
        dateFiled = request.form.get("dateFiled")
        dateOfUse = request.form.get("dateOfUse")
        expectedReturn = request.form.get("expectedReturn", "").strip()
        approvedBy = request.form.get("ApprovedBy", "").strip()
        time = request.form.get("time")
        yearAndSection = request.form.get("yearAndSection", "").strip()
        numberOfStudent = request.form.get("numberOfStudent")

        # Item rows: name + quantity + remarks (one reservation row per unit)
        itemNames, itemRemarks, error = read_reservation_items(
            request.form.getlist("item[]"),
            request.form.getlist("qty[]"),
            request.form.getlist("itemRemarks[]"))
        if error:
            return error, 400

        if not all([
            schoolID, teacher, approvedBy,
            dateFiled, dateOfUse, time,
            yearAndSection, numberOfStudent, expectedReturn
        ]) or not itemNames:
            return "Please complete all required fields.", 400

        if not valid_name(teacher):
            return NAME_ERROR.format(label="Teacher in charge"), 400
        if not valid_name(approvedBy):
            return NAME_ERROR.format(label="Approved by"), 400
        if not str(numberOfStudent).strip().isdigit() or int(numberOfStudent) < 1:
            return "Number of students must be a number.", 400

        start, end, error = read_reservation_times(time, request.form.get("endTime"))
        if error:
            return error, 400

        day = parse_day(dateOfUse)
        if day is None:
            return "Please enter a valid date of activity.", 400
        if day < date.today():
            return "The date of activity cannot be in the past.", 400

        back = parse_day(expectedReturn)
        if back is None:
            return "Please enter a valid expected return date.", 400
        if back < day:
            return "The expected return date cannot be before the date of activity.", 400

        # Lock the database BEFORE checking, so two people submitting at the
        # same moment can't both pass the check and double-book a unit.
        cursor.execute("BEGIN IMMEDIATE")

        itemIDs, problems = plan_reservation(cursor, itemNames, dateOfUse, start, end)

        if problems:
            conn.rollback()
            # JSON so the page can pop up each item with its expected return date
            return jsonify(success=False, conflict=True, problems=problems,
                           error=" ".join(p["message"] for p in problems)), 409

        cursor.execute("""
                        SELECT COALESCE(MAX(ID), 0) + 1
                        FROM Reservation
                    """)
        reservationID = cursor.fetchone()[0]

        endTime = format_clock(end)

        # remarks belong to the item (type) they were typed for
        marks = ",".join("?" * len(itemIDs))
        cursor.execute(
            f"SELECT ItemID, UPPER(TRIM(Type)) FROM Items WHERE ItemID IN ({marks})", itemIDs)
        type_of = dict(cursor.fetchall())

        # Save one reservation row for each unit
        for itemID in itemIDs:
            cursor.execute("""
                INSERT INTO Reservation (
                    ID,
                    SchoolID,
                    ItemID,
                    activity,
                    objective,
                    teacher,
                    dateFiled,
                    dateOfUse,
                    expectedReturn,
                    ApprovedBy,
                    time,
                    endTime,
                    yearAndSection,
                    numberOfStudent,
                    remarks
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, (
                reservationID,
                schoolID,
                itemID,
                activity,
                objective,
                teacher,
                dateFiled,
                dateOfUse,
                back.isoformat(),
                approvedBy,
                time,
                endTime,
                yearAndSection,
                numberOfStudent,
                itemRemarks.get(type_of.get(itemID), "")
            ))

        conn.commit()

        # Tell JavaScript that saving succeeded
        return jsonify(success=True, reservationID=reservationID)

    except sqlite3.Error:
        conn.rollback()
        app.logger.exception("Failed to save reservation")
        return "A database error occurred while saving the reservation.", 500

    finally:
        conn.close()


# ---------- Forms page actions: modify / confirm return ----------
@app.route("/api/reservations/<int:group_id>/modify", methods=["POST"])
@isLogin
def modify_reservation(group_id):
    """Change the expected return date of a reservation."""
    data = request.get_json(silent=True) or {}
    back = parse_day(data.get("expectedReturn"))
    if back is None:
        return jsonify(success=False, error="Please enter a valid expected return date."), 400

    db = get_db()
    row = db.execute("SELECT dateOfUse, returnedAt FROM Reservation WHERE ID = ? LIMIT 1",
                     (group_id,)).fetchone()
    if not row:
        return jsonify(success=False, error="Reservation not found."), 404
    if (row["returnedAt"] or "").strip():
        return jsonify(success=False, error="This reservation is already returned."), 409

    first = parse_day(row["dateOfUse"])
    if first and back < first:
        return jsonify(success=False, error="The expected return date cannot be before the date of activity."), 400

    db.execute("UPDATE Reservation SET expectedReturn = ? WHERE ID = ?",
               (back.isoformat(), group_id))
    db.commit()
    return jsonify(success=True, expectedReturn=back.isoformat())


@app.route("/api/reservations/<int:group_id>/return", methods=["POST"])
@isLogin
def confirm_reservation_return(group_id):
    """Confirm that the reserved materials were handed back."""
    db = get_db()
    row = db.execute("SELECT dateOfUse, returnedAt FROM Reservation WHERE ID = ? LIMIT 1",
                     (group_id,)).fetchone()
    if not row:
        return jsonify(success=False, error="Reservation not found."), 404
    if (row["returnedAt"] or "").strip():
        return jsonify(success=False, error="This reservation is already marked as returned."), 409

    first = parse_day(row["dateOfUse"])
    if first and first > ph_today():
        return jsonify(success=False, error=(
            f"The activity is on {first.isoformat()}. "
            "Returns can only be confirmed on or after that date.")), 400

    db.execute("""
        UPDATE Reservation SET returnedAt = ?
        WHERE ID = ? AND (returnedAt IS NULL OR TRIM(returnedAt) = '')
    """, (ph_today().isoformat(), group_id))
    db.commit()
    return jsonify(success=True, returnedAt=ph_today().isoformat())


@app.route("/api/requisitions/<int:req_id>/return", methods=["POST"])
@isLogin
def confirm_requisition_return(req_id):
    """Confirm that the requisitioned apparatus came back; frees its units."""
    db = get_db()
    row = db.execute("SELECT DateReturned FROM Requisition WHERE RequisitionID = ?",
                     (req_id,)).fetchone()
    if not row:
        return jsonify(success=False, error="Requisition not found."), 404
    if (row["DateReturned"] or "").strip():
        return jsonify(success=False, error="This requisition is already marked as returned."), 409

    try:
        db.execute("""
            UPDATE Requisition SET DateReturned = ?, Status = 'Returned'
            WHERE RequisitionID = ?
        """, (ph_today().isoformat(), req_id))
        db.execute("""
            UPDATE Items SET Status = 'AVAILABLE'
            WHERE UPPER(TRIM(Status)) = 'BORROWED'
              AND UPPER(TRIM(Code)) IN (
                  SELECT UPPER(TRIM(c.Code))
                  FROM RequisitionItemCodes c
                  JOIN RequisitionItems ri ON ri.ItemID = c.ReqItemID
                  WHERE ri.RequisitionID = ?)
        """, (req_id,))
        db.commit()
    except sqlite3.Error:
        db.rollback()
        app.logger.exception("Failed to confirm requisition return")
        return jsonify(success=False, error="Database error while saving the return."), 500
    return jsonify(success=True)


@app.route("/api/breakage/<int:report_id>/pay", methods=["POST"])
@isLogin
def mark_breakage_paid(report_id):
    """The breakage charge was paid."""
    db = get_db()
    row = db.execute("SELECT paid FROM BreakageReport WHERE breakageID = ?",
                     (report_id,)).fetchone()
    if not row:
        return jsonify(success=False, error="Breakage report not found."), 404
    if row["paid"]:
        return jsonify(success=False, error="This report is already marked as paid."), 409

    db.execute("UPDATE BreakageReport SET paid = 1, paidAt = ? WHERE breakageID = ?",
               (ph_today().isoformat(), report_id))
    db.commit()
    return jsonify(success=True, paidAt=ph_today().isoformat())


def clean_members(raw):
    """Optional 'students involved' list from the request: trimmed, no blanks, no repeats."""
    seen, out = set(), []
    for m in (raw if isinstance(raw, list) else []):
        text = str(m or "").strip()[:120]
        if text and text.lower() not in seen:
            seen.add(text.lower())
            out.append(text)
    return out[:30]


# ---------- Overdue reservation / requisition: returned with a breakage report ----------
@app.route("/api/overdue/<kind>/<int:rec_id>/breakage", methods=["POST"])
@superadmin_required
def overdue_breakage(kind, rec_id):
    """Close an overdue reservation or requisition AND file a breakage report for
    what came back damaged (same report the Returning page files for a borrow)."""
    if kind not in ("reservation", "requisition"):
        return jsonify(success=False, error="Unknown record type."), 404

    data = request.get_json(silent=True) or {}
    subject    = (data.get("subject") or "").strip()
    instructor = (data.get("instructor") or "").strip()
    item       = (data.get("item") or "").strip()
    code       = (data.get("itemCode") or "").strip().upper()
    remarks    = (data.get("remarks") or "").strip()
    pay_day    = parse_day(data.get("expectedPayDate"))
    course     = (data.get("courseSection") or "").strip()[:80]

    if not subject or not instructor or not item:
        return jsonify(success=False, error="Subject, instructor and the broken item are required."), 400
    if not valid_name(instructor):
        return jsonify(success=False, error=NAME_ERROR.format(label="Instructor")), 400
    if pay_day is None:
        return jsonify(success=False, error="Please enter the expected date to pay."), 400
    try:
        unit_cost = float(data.get("unitCost") or 0)
    except (ValueError, TypeError):
        return jsonify(success=False, error="Please enter a valid unit cost."), 400
    if unit_cost < 0:
        return jsonify(success=False, error="Unit cost cannot be negative."), 400

    db = get_db()
    today = ph_today().isoformat()

    if kind == "reservation":
        row = db.execute("SELECT teacher, yearAndSection, returnedAt FROM Reservation WHERE ID = ? LIMIT 1", (rec_id,)).fetchone()
        if not row:
            return jsonify(success=False, error="Reservation not found."), 404
        if (row["returnedAt"] or "").strip():
            return jsonify(success=False, error="This reservation is already returned."), 409
        leader = row["teacher"]
        course = course or (row["yearAndSection"] or "").strip()
    else:
        row = db.execute("SELECT GroupLeader, CourseSection, DateReturned FROM Requisition WHERE RequisitionID = ?",
                         (rec_id,)).fetchone()
        if not row:
            return jsonify(success=False, error="Requisition not found."), 404
        if (row["DateReturned"] or "").strip():
            return jsonify(success=False, error="This requisition is already returned."), 409
        leader = row["GroupLeader"] or row["CourseSection"]
        course = course or (row["CourseSection"] or "").strip()

    try:
        cur = db.execute("""
            INSERT INTO BreakageReport (
                subject, groupNo, schedule, instructor, courseSection,
                date, preparedBy, groupLeader, totalAmount, expectedPayDate
            ) VALUES (?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?)
        """, (subject, instructor, course or None, today, session.get("username"),
              leader, round(unit_cost, 2), pay_day.isoformat()))
        bid = cur.lastrowid
        members = clean_members(data.get("members"))          # optional: students involved
        if leader and leader.strip().lower() not in [m.lower() for m in members]:
            members.insert(0, leader)
        for m in members:
            db.execute("INSERT INTO BreakageMembers (breakageID, memberDetails) VALUES (?, ?)", (bid, m))
        db.execute("""INSERT INTO BreakageItems (breakageID, item, description, itemCode, remarks, unitCost)
                      VALUES (?, ?, ?, ?, ?, ?)""", (bid, item, "", code, remarks, unit_cost))

        if kind == "reservation":
            db.execute("""UPDATE Reservation SET returnedAt = ?
                          WHERE ID = ? AND (returnedAt IS NULL OR TRIM(returnedAt) = '')""", (today, rec_id))
        else:
            db.execute("UPDATE Requisition SET DateReturned = ?, Status = 'Returned' WHERE RequisitionID = ?",
                       (today, rec_id))
            db.execute("""
                UPDATE Items SET Status = 'AVAILABLE'
                WHERE UPPER(TRIM(Status)) = 'BORROWED'
                  AND UPPER(TRIM(Code)) IN (
                      SELECT UPPER(TRIM(c.Code)) FROM RequisitionItemCodes c
                      JOIN RequisitionItems ri ON ri.ItemID = c.ReqItemID
                      WHERE ri.RequisitionID = ?)""", (rec_id,))
        if code:   # the broken unit is flagged BROKEN, not available
            db.execute("UPDATE Items SET Status = 'BROKEN' WHERE UPPER(TRIM(Code)) = ?", (code,))
        db.commit()
    except sqlite3.Error:
        db.rollback()
        app.logger.exception("Failed to file overdue breakage")
        return jsonify(success=False, error="Database error while saving the breakage report."), 500

    return jsonify(success=True, breakageID=bid, message="Returned and breakage report filed.")


# ---------- Notification page: modify the due date of an overdue item ----------
def _new_due_date(minimum=None):
    """Read {"date": "..."} from the request. Returns (date, error_response)."""
    data = request.get_json(silent=True) or {}
    day = parse_day(data.get("date"))
    if day is None:
        return None, (jsonify(success=False, error="Please pick a valid date."), 400)
    if minimum and day < minimum:
        return None, (jsonify(success=False,
                              error=f"The date cannot be before {minimum.isoformat()}."), 400)
    return day, None


@app.route("/api/borrows/<int:log_id>/modify", methods=["POST"])
@superadmin_required
def modify_borrow_due(log_id):
    db = get_db()
    row = db.execute("SELECT DateBorrowed, DateReturned FROM Log WHERE LogID = ?", (log_id,)).fetchone()
    if not row:
        return jsonify(success=False, error="Borrow record not found."), 404
    if (row["DateReturned"] or "").strip():
        return jsonify(success=False, error="This item is already returned."), 409
    day, err = _new_due_date(_parse_any_date(row["DateBorrowed"]))
    if err:
        return err
    db.execute("UPDATE Log SET ExpectedReturnDate = ? WHERE LogID = ?", (day.isoformat(), log_id))
    db.commit()
    return jsonify(success=True, date=day.isoformat())


@app.route("/api/borrows/<int:log_id>/return", methods=["POST"])
@superadmin_required
def confirm_borrow_return(log_id):
    """Confirm Return for one borrowed unit (same effect as the Returning page)."""
    db = get_db()
    row = db.execute("SELECT ItemID, DateReturned FROM Log WHERE LogID = ?", (log_id,)).fetchone()
    if not row:
        return jsonify(success=False, error="Borrow record not found."), 404
    if (row["DateReturned"] or "").strip():
        return jsonify(success=False, error="This item is already returned."), 409
    db.execute("UPDATE Log SET DateReturned = ?, ReturnStatus = 'RETURNED' WHERE LogID = ?",
               (ph_today().isoformat(), log_id))
    db.execute("""UPDATE Items SET Status = 'AVAILABLE'
                  WHERE ItemID = ? AND UPPER(TRIM(Status)) = 'BORROWED'""", (row["ItemID"],))
    db.commit()
    return jsonify(success=True, message="Item returned.")


@app.route("/api/requisitions/<int:req_id>/modify", methods=["POST"])
@superadmin_required
def modify_requisition_due(req_id):
    db = get_db()
    row = db.execute("SELECT DateBorrowed, DateReturned FROM Requisition WHERE RequisitionID = ?",
                     (req_id,)).fetchone()
    if not row:
        return jsonify(success=False, error="Requisition not found."), 404
    if (row["DateReturned"] or "").strip():
        return jsonify(success=False, error="This requisition is already returned."), 409
    day, err = _new_due_date(parse_day(row["DateBorrowed"]))
    if err:
        return err
    db.execute("UPDATE Requisition SET ExpectedReturnDate = ? WHERE RequisitionID = ?",
               (day.isoformat(), req_id))
    db.commit()
    return jsonify(success=True, date=day.isoformat())


@app.route("/api/breakage/<int:report_id>/modify", methods=["POST"])
@superadmin_required
def modify_breakage_due(report_id):
    db = get_db()
    row = db.execute("SELECT paid FROM BreakageReport WHERE breakageID = ?", (report_id,)).fetchone()
    if not row:
        return jsonify(success=False, error="Breakage report not found."), 404
    if row["paid"]:
        return jsonify(success=False, error="This report is already paid."), 409
    day, err = _new_due_date()
    if err:
        return err
    db.execute("UPDATE BreakageReport SET expectedPayDate = ? WHERE breakageID = ?",
               (day.isoformat(), report_id))
    db.commit()
    return jsonify(success=True, date=day.isoformat())


@app.route('/printReservation/<int:reservationID>')
def printReservation(reservationID):
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()

    cursor.execute("""
        SELECT *
        FROM Reservation
        WHERE ReservationID = ?
    """, (reservationID,))

    reservation = cursor.fetchone()
    conn.close()

    if reservation is None:
        return "Reservation not found", 404

    return render_template(
        'printReservation.html',
        reservation=reservation
    )

## BREAKAGE





@app.route('/saveBreakage', methods=['POST'])
@isLogin
def saveBreakage():
    conn = sqlite3.connect(DB_PATH, timeout=5)
    conn.execute("PRAGMA foreign_keys = ON")
    cursor = conn.cursor()

    try:
        # Main report fields
        subject = request.form.get('subject', '').strip()
        groupNo = request.form.get('groupNo', '').strip()
        schedule = request.form.get('schedule', '').strip()
        expectedPayText = request.form.get('expectedPayDate', '').strip()
        instructor = request.form.get('instructor', '').strip()
        courseSection = request.form.get('courseSection', '').strip()
        reportDate = request.form.get('date', '').strip()
        preparedBy = request.form.get('preparedBy', '').strip()
        groupLeader = request.form.get('groupLeader', '').strip()

        # Group members
        members = [
            member.strip()
            for member in request.form.getlist('member[]')
            if member.strip()
        ]

        # Item fields
        itemsList = request.form.getlist('item[]')
        descriptions = request.form.getlist('description[]')
        itemCodes = request.form.getlist('itemCode[]')
        remarksList = request.form.getlist('remarks[]')
        unitCosts = request.form.getlist('unitCost[]')

        # Validate required report fields
        if not subject or not instructor or not reportDate or not members:
            return "Please complete the required report fields and members.", 400

        if not preparedBy or not groupLeader:
            return "Prepared by and the group leader's signature are required.", 400

        for label, value in (("Instructor", instructor), ("Prepared by", preparedBy),
                             ("Group leader", groupLeader)):
            if not valid_name(value):
                return NAME_ERROR.format(label=label), 400

        payDay = parse_day(expectedPayText)
        if payDay is None:
            return "Please enter the expected date to pay.", 400
        reportDay = parse_day(reportDate)
        if reportDay and payDay < reportDay:
            return "The expected date to pay cannot be before the report date.", 400

        # Validate matching item rows
        if not (
            len(itemsList) == len(descriptions)
            == len(itemCodes) == len(remarksList)
            == len(unitCosts)
        ):
            return "The item rows contain mismatched fields.", 400

        items = []

        for i in range(len(itemsList)):
            itemName = itemsList[i].strip()
            description = descriptions[i].strip()
            itemCode = itemCodes[i].strip().upper()
            remarks = remarksList[i].strip()

            # Skip completely empty rows
            if not itemName and not itemCode and not description:
                continue

            # Validate required item fields
            if not itemName or not itemCode:
                return "Every damaged item needs an item name and item code.", 400

            # Validate item code using the reusable function
            if not isValidItemCode(cursor, itemCode):
                return (
                    f"Invalid item code '{itemCode}'. "
                    "Please enter a valid inventory code."
                ), 400

            # Validate unit cost
            try:
                unitCost = float(unitCosts[i] or 0)
            except (ValueError, TypeError):
                return "Please enter a valid unit cost.", 400

            if unitCost < 0:
                return "Unit cost cannot be negative.", 400

            # Store item details
            items.append((
                itemName,
                description,
                itemCode,
                remarks,
                unitCost
            ))

        if not items:
            return "Please enter at least one damaged item.", 400

        # Calculate grand total for the report
        reportTotal = round(sum(item[4] for item in items), 2)

        # Start transaction
        cursor.execute("BEGIN")

        # Save main report with grand total
        cursor.execute("""
            INSERT INTO BreakageReport (
                subject, groupNo, schedule, instructor,
                courseSection, date, preparedBy, groupLeader,
                totalAmount, expectedPayDate
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            subject, groupNo, schedule, instructor,
            courseSection, reportDate, preparedBy, groupLeader,
            reportTotal, payDay.isoformat()
        ))

        breakageID = cursor.lastrowid

        # Save group members
        cursor.executemany("""
            INSERT INTO BreakageMembers (
                breakageID, memberDetails
            )
            VALUES (?, ?)
        """, [
            (breakageID, member)
            for member in members
        ])

        # Save damaged items without totalAmount
        cursor.executemany("""
            INSERT INTO BreakageItems (
                breakageID, item, description,
                itemCode, remarks, unitCost
            )
            VALUES (?, ?, ?, ?, ?, ?)
        """, [
            (breakageID, *item)
            for item in items
        ])

        # Update inventory status to BROKEN
        for item in items:
            cursor.execute("""
                UPDATE Items
                SET Status = 'BROKEN'
                WHERE UPPER(TRIM(Code)) = ?
            """, (item[2],))

        conn.commit()

        return redirect(url_for('broken'))

    except sqlite3.Error:
        conn.rollback()
        app.logger.exception("Failed to save breakage report")
        return (
            "A database error occurred while saving the report. "
            "Check the Flask terminal."
        ), 500

    finally:
        conn.close()






# REQUISITION


@app.route('/submit_requisition', methods=['POST'])
@isLogin
def submit_requisition():


    conn = sqlite3.connect(DB_PATH, timeout=5)
    conn.execute("PRAGMA foreign_keys = ON")
    cursor = conn.cursor()


    try:
        # Main requisition information
        courseSection = request.form.get('CourseSection', '').strip()
        experimentNo = request.form.get('ExperimentNo', '').strip()
        groupNo = request.form.get('GroupNo', '').strip()
        title = request.form.get('Title', '').strip()
        groupLeader = request.form.get('GroupLeader', '').strip()
        dateBorrowed = request.form.get('DateBorrowed', '').strip()
        expectedReturnText = request.form.get('ExpectedReturnDate', '').strip()


        notedBy = request.form.get('NotedBy', '').strip()
        receivedBy = request.form.get('ReceivedBy', '').strip()
        issuedBy = request.form.get('IssuedBy', '').strip()

        # Borrower (auto-filled on the form from the student / employee ID)
        role = request.form.get('Role', '').strip() or "Student"
        studentid = request.form.get('StudentID', '').strip()
        borrowerName = request.form.get('BorrowerName', '').strip()
        borrowerEmail = request.form.get('Email', '').strip()
        institute = request.form.get('Institute', '').strip()
        contact = request.form.get('Contact', '').strip()


        # Group members
        members = [
            member.strip()
            for member in request.form.getlist('member[]')
            if member.strip()
        ]


        # Requested items
        quantities = request.form.getlist('quantity')
        itemNames = request.form.getlist('itemName')
        descriptions = request.form.getlist('description')
        itemCodesRaw = request.form.getlist('itemCodes')


        # Validate required fields
        if not courseSection or not dateBorrowed or not members:
            return "Please complete the required fields and members.", 400

        if role not in BORROWER_ROLES:
            return "Please choose Student, Teacher or Others.", 400
        if role == "Student" and not studentid:
            return "A student ID is required for students.", 400
        if not borrowerName:
            return "Please enter the borrower's name.", 400
        if not valid_name(borrowerName):
            return NAME_ERROR.format(label="Name"), 400
        if not valid_contact(contact):
            return CONTACT_ERROR, 400

        for label, value in (("Noted by", notedBy), ("Received by", receivedBy),
                             ("Issued by", issuedBy)):
            if value and not valid_name(value):
                return NAME_ERROR.format(label=label), 400

        borrowedDay = parse_day(dateBorrowed)
        returnDay = parse_day(expectedReturnText)
        if borrowedDay is None:
            return "Please enter a valid date borrowed.", 400
        if returnDay is None:
            return "Please enter the expected return date.", 400
        if returnDay < borrowedDay:
            return "The expected return date cannot be before the date borrowed.", 400


        if not (
            len(quantities) == len(itemNames) == len(descriptions) == len(itemCodesRaw)
        ):
            return "The item rows contain mismatched fields.", 400


        items = []
        seenCodes = set()

        for qty, item, description, codesRaw in zip(
            quantities, itemNames, descriptions, itemCodesRaw
        ):
            item = item.strip()
            description = description.strip()
            codes = list(dict.fromkeys(
                c.strip().upper() for c in codesRaw.split(',') if c.strip()
            ))

            # Skip empty rows
            if not item and not codes and not description and not qty.strip():
                continue

            if not item:
                return "Please select a material for every item row.", 400

            if not codes:
                return f"Please enter or scan the item code for {item}.", 400

            for code in codes:
                if code in seenCodes:
                    return f"Item code {code} is listed more than once.", 400
                seenCodes.add(code)

                ok, message = check_requisition_code(cursor, code, item)
                if not ok:
                    return message, 400

            # quantity is always the number of item codes entered
            items.append((len(codes), item, description, codes))


        if not items:
            return "Please enter at least one requested item.", 400


        # Start transaction
        cursor.execute("BEGIN")


        # Save / refresh the borrower exactly like a borrow does
        studentid = resolve_borrower_id(cursor, studentid, borrowerName, role)
        checkStudent(cursor, studentid, borrowerName, borrowerEmail, institute, contact, role)


        # Save main requisition
        cursor.execute("""
            INSERT INTO Requisition (
                SchoolID,
                Role,
                CourseSection,
                ExperimentNo,
                GroupNo,
                Title,
                GroupLeader,
                DateBorrowed,
                ExpectedReturnDate,
                NotedBy,
                ReceivedBy,
                IssuedBy
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            studentid,
            role,
            courseSection,
            experimentNo,
            groupNo,
            title,
            groupLeader,
            borrowedDay.isoformat(),
            returnDay.isoformat(),
            notedBy,
            receivedBy,
            issuedBy
        ))


        requisitionID = cursor.lastrowid


        # Save members
        cursor.executemany("""
            INSERT INTO RequisitionMembers (
                RequisitionID, MemberInfo
            )
            VALUES (?, ?)
        """, [
            (requisitionID, member)
            for member in members
        ])


        # Save requested items + the exact units (item codes) issued
        for qty, item, description, codes in items:
            cursor.execute("""
                INSERT INTO RequisitionItems (
                    RequisitionID,
                    Quantity,
                    ItemName,
                    Description
                )
                VALUES (?, ?, ?, ?)
            """, (requisitionID, qty, item, description))

            reqItemID = cursor.lastrowid

            for code in codes:
                cursor.execute("""
                    INSERT INTO RequisitionItemCodes (ReqItemID, Code)
                    VALUES (?, ?)
                """, (reqItemID, code))

                if REQUISITION_MARKS_BORROWED:
                    cursor.execute("""
                        UPDATE Items
                        SET Status = 'BORROWED'
                        WHERE UPPER(TRIM(Code)) = ?
                          AND UPPER(TRIM(Status)) = 'AVAILABLE'
                    """, (code,))

                    # someone else took it between the check and the save
                    if cursor.rowcount < 1:
                        conn.rollback()
                        return (
                            f"Item {code} was just taken. "
                            "Please choose another unit."
                        ), 409


        conn.commit()


        if request.headers.get('X-Requested-With') == 'fetch':
            # the form shows its printable summary, then sends the user to the Forms page
            return jsonify(success=True, requisitionID=requisitionID, borrowerID=studentid)
        return redirect(url_for('broken'))     # the Forms page builds all the data it needs


    except sqlite3.Error:
        conn.rollback()
        app.logger.exception("Failed to save requisition")
        return "A database error occurred while saving the requisition.", 500


    except Exception:
        conn.rollback()
        app.logger.exception("Unexpected requisition error")
        return "Failed to submit requisition.", 500


    finally:
        conn.close()




@app.route('/requisition_records')
@isLogin
def requisition_records():


    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()


    cursor.execute("""
        SELECT * FROM Requisition
        ORDER BY RequisitionID DESC
    """)


    requisitions = cursor.fetchall()


    conn.close()


    return render_template(
        "broken.html",
        requisitions=requisitions
    )







# ============================================================
# LOGIN HISTORY (permanent audit trail: success / failed / blocked)
# LoginAttempts above is only the short-lived lockout counter.
# ============================================================
HISTORY_KEEP_DAYS = 90
LOGIN_RESULTS = ("SUCCESS", "FAILED", "BLOCKED", "NOT VERIFIED")

LOGIN_HISTORY_SCHEMA = """
CREATE TABLE IF NOT EXISTS LoginHistory (
    historyId   INTEGER PRIMARY KEY AUTOINCREMENT,
    userId      INTEGER,
    Name        TEXT NOT NULL,
    result      TEXT NOT NULL
                CHECK (result IN ('SUCCESS', 'FAILED', 'BLOCKED', 'NOT VERIFIED')),
    ip          TEXT,
    userAgent   TEXT,
    attemptedAt TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_loginhistory_time   ON LoginHistory (attemptedAt DESC);
CREATE INDEX IF NOT EXISTS idx_loginhistory_result ON LoginHistory (result, attemptedAt DESC);
CREATE INDEX IF NOT EXISTS idx_loginhistory_name   ON LoginHistory (Name, attemptedAt DESC);
"""


def init_login_history():
    conn = sqlite3.connect(DB_PATH, timeout=5)
    try:
        conn.executescript(LOGIN_HISTORY_SCHEMA)
        conn.commit()
    finally:
        conn.close()


init_login_history()


REQUISITION_CODES_SCHEMA = """
CREATE TABLE IF NOT EXISTS RequisitionItemCodes (
    ReqItemID INTEGER NOT NULL,          -- RequisitionItems.ItemID
    Code      TEXT    NOT NULL,          -- Items.Code of the unit issued
    PRIMARY KEY (ReqItemID, Code),
    FOREIGN KEY (ReqItemID) REFERENCES RequisitionItems (ItemID) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_reqcodes_code ON RequisitionItemCodes (Code);
"""


def init_requisition_codes():
    conn = sqlite3.connect(DB_PATH, timeout=5)
    try:
        conn.executescript(REQUISITION_CODES_SCHEMA)
        conn.commit()
    finally:
        conn.close()


init_requisition_codes()




# Reservation needs an end time for overlap detection
def init_reservation_endtime():
    conn = sqlite3.connect(DB_PATH, timeout=5)
    try:
        cols = [r[1] for r in conn.execute("PRAGMA table_info(Reservation)")]
        if "endTime" not in cols:
            conn.execute("ALTER TABLE Reservation ADD COLUMN endTime TEXT")
        conn.execute("""
            CREATE INDEX IF NOT EXISTS idx_reservation_unit_date
            ON Reservation (ItemID, dateOfUse)
        """)
        conn.commit()
    finally:
        conn.close()


init_reservation_endtime()


# Log needs to remember HOW an item came back (good vs broken) and the linked breakage report
def init_log_returnstatus():
    conn = sqlite3.connect(DB_PATH, timeout=5)
    try:
        cols = [r[1] for r in conn.execute("PRAGMA table_info(Log)")]
        if "ReturnStatus" not in cols:
            conn.execute("ALTER TABLE Log ADD COLUMN ReturnStatus TEXT")
            # Back-fill: anything already returned was a normal return
            conn.execute("""
                UPDATE Log SET ReturnStatus = 'RETURNED'
                WHERE DateReturned IS NOT NULL AND DateReturned <> ''
            """)
        if "BreakageID" not in cols:
            conn.execute("ALTER TABLE Log ADD COLUMN BreakageID INTEGER")
        conn.execute("""
            CREATE INDEX IF NOT EXISTS idx_log_returnstatus
            ON Log (ReturnStatus, DateReturned)
        """)
        conn.commit()
    finally:
        conn.close()


init_log_returnstatus()


# ------------------------------------------------------------
# Schema v2: roles, borrow slips, return / payment tracking.
# Safe to run on every start (every step checks first).
# ------------------------------------------------------------
BORROW_SLIP_SCHEMA = """
CREATE TABLE IF NOT EXISTS BorrowSlip (
    SlipID             INTEGER PRIMARY KEY AUTOINCREMENT,
    SchoolID           TEXT NOT NULL,
    Role               TEXT NOT NULL DEFAULT 'Student',
    CourseSection      TEXT,
    ExperimentNo       TEXT,
    GroupNo            TEXT,
    Title              TEXT,
    GroupLeader        TEXT,
    DateBorrowed       TEXT,
    ExpectedReturnDate TEXT,
    NotedBy            TEXT,
    ReceivedBy         TEXT,
    IssuedBy           TEXT,
    ApprovedBy         TEXT,
    Remarks            TEXT,
    CreatedAt          TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS BorrowSlipMembers (
    MemberID   INTEGER PRIMARY KEY AUTOINCREMENT,
    SlipID     INTEGER NOT NULL,
    MemberInfo TEXT NOT NULL,
    FOREIGN KEY (SlipID) REFERENCES BorrowSlip(SlipID) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_borrowslip_section ON BorrowSlip (CourseSection);
"""

BORROWER_REBUILD = """
PRAGMA foreign_keys = OFF;
BEGIN;
CREATE TABLE Borrower_new (
    "SchoolID"     TEXT,
    "BorrowerName" TEXT NOT NULL,
    "Email"        TEXT NOT NULL,
    "Department"   TEXT NOT NULL,
    "Contact"      TEXT NOT NULL,
    "Remarks"      TEXT,
    "Role"         TEXT NOT NULL DEFAULT 'Student',
    PRIMARY KEY ("SchoolID")
);
INSERT INTO Borrower_new (SchoolID, BorrowerName, Email, Department, Contact, Remarks, Role)
SELECT SchoolID, BorrowerName, Email, Department,
       CASE
         WHEN typeof(Contact) = 'integer'
              AND length(CAST(Contact AS TEXT)) = 10
              AND CAST(Contact AS TEXT) LIKE '9%'
         THEN '0' || CAST(Contact AS TEXT)      -- the leading 0 was lost when it was stored as a number
         ELSE CAST(Contact AS TEXT)
       END,
       Remarks, 'Student'
FROM Borrower;
DROP TABLE Borrower;
ALTER TABLE Borrower_new RENAME TO Borrower;
COMMIT;
PRAGMA foreign_keys = ON;
"""


def init_schema_v2():
    conn = sqlite3.connect(DB_PATH, timeout=10)
    try:
        def columns(table):
            return {r[1]: (r[2] or "").upper() for r in conn.execute(f"PRAGMA table_info({table})")}

        def add(table, column, ddl):
            if column not in columns(table):
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}")

        # Reservation: quantity is one row per unit; add return tracking + remarks
        add("Reservation", "expectedReturn", "TEXT")
        add("Reservation", "returnedAt", "TEXT")
        add("Reservation", "remarks", "TEXT")

        # Requisition: expected return + actual return
        add("Requisition", "ExpectedReturnDate", "TEXT")
        add("Requisition", "DateReturned", "TEXT")
        add("Requisition", "SchoolID", "TEXT")      # who requisitioned (links to Borrower)
        add("Requisition", "Role", "TEXT")

        # Breakage: payment tracking
        add("BreakageReport", "expectedPayDate", "TEXT")
        add("BreakageReport", "paid", "INTEGER NOT NULL DEFAULT 0")
        add("BreakageReport", "paidAt", "TEXT")

        # Log rows can point at the borrow slip they came from
        add("Log", "SlipID", "INTEGER")
        conn.commit()

        conn.executescript(BORROW_SLIP_SCHEMA)

        # Borrower: Contact must be TEXT (keeps the leading 0), plus a Role column
        cols = columns("Borrower")
        if "ROLE" not in {c.upper() for c in cols} or cols.get("Contact", "") != "TEXT":
            try:
                conn.executescript(BORROWER_REBUILD)
            except sqlite3.Error:
                try:
                    conn.execute("ROLLBACK")
                except sqlite3.Error:
                    pass
                raise

        # One username only (case-insensitive)
        try:
            conn.execute("""
                CREATE UNIQUE INDEX IF NOT EXISTS idx_users_name_nocase
                ON Users (Name COLLATE NOCASE)
            """)
            conn.commit()
        except sqlite3.IntegrityError:
            app.logger.warning("Users has duplicate names; unique index not created.")
    finally:
        conn.close()


init_schema_v2()


# ------------------------------------------------------------
# Overdue (used by the Notification page, sidebar badge, dashboard alert)
# ------------------------------------------------------------
def collect_overdue(conn):
    """Everything that is past its date and still open:
    borrows not returned, reservations not returned, requisitions not returned,
    breakage charges not paid."""
    conn.row_factory = sqlite3.Row
    today = ph_today()
    out = {"borrows": [], "reservations": [], "requisitions": [], "breakages": []}

    for r in conn.execute("""
        SELECT Log.LogID, Log.ExpectedReturnDate, Log.DateBorrowed,
               Borrower.BorrowerName, Borrower.SchoolID, Borrower.Contact,
               Items.Type, Items.Code, BorrowSlip.CourseSection AS course
        FROM Log
        JOIN Borrower ON Log.SchoolID = Borrower.SchoolID
        JOIN Items    ON Log.ItemID   = Items.ItemID
        LEFT JOIN BorrowSlip ON Log.SlipID = BorrowSlip.SlipID
        WHERE Log.DateReturned IS NULL OR TRIM(Log.DateReturned) = ''
    """):
        due = _parse_any_date(r["ExpectedReturnDate"])
        if due and due < today:
            out["borrows"].append({
                "id": r["LogID"], "dueISO": due.isoformat(), "course": r["course"] or "",
                "who": r["BorrowerName"], "schoolID": r["SchoolID"], "contact": r["Contact"],
                "what": f'{r["Type"]} ({r["Code"]})', "due": r["ExpectedReturnDate"],
                "days": (today - due).days,
            })

    for r in conn.execute("""
        SELECT ID, MAX(teacher) AS teacher, MAX(SchoolID) AS SchoolID, MAX(activity) AS activity,
               MAX(dateOfUse) AS dateOfUse, MAX(expectedReturn) AS expectedReturn,
               MAX(yearAndSection) AS yearAndSection,
               COUNT(*) AS units
        FROM Reservation
        WHERE expectedReturn IS NOT NULL AND TRIM(expectedReturn) <> ''
          AND (returnedAt IS NULL OR TRIM(returnedAt) = '')
        GROUP BY ID
    """):
        due = parse_day(r["expectedReturn"])
        if due and due < today:
            out["reservations"].append({
                "id": r["ID"], "dueISO": due.isoformat(), "course": r["yearAndSection"] or "",
                "who": r["teacher"], "schoolID": r["SchoolID"],
                "what": f'{r["activity"] or "Reservation"} - {r["units"]} unit(s)',
                "due": r["expectedReturn"], "days": (today - due).days,
            })

    for r in conn.execute("""
        SELECT RequisitionID, CourseSection, GroupLeader, Title, ExpectedReturnDate
        FROM Requisition
        WHERE ExpectedReturnDate IS NOT NULL AND TRIM(ExpectedReturnDate) <> ''
          AND (DateReturned IS NULL OR TRIM(DateReturned) = '')
    """):
        due = parse_day(r["ExpectedReturnDate"])
        if due and due < today:
            out["requisitions"].append({
                "id": r["RequisitionID"], "dueISO": due.isoformat(), "course": r["CourseSection"] or "",
                "who": r["GroupLeader"] or r["CourseSection"],
                "what": f'{r["CourseSection"]} - {r["Title"] or "Requisition"}',
                "due": r["ExpectedReturnDate"], "days": (today - due).days,
            })

    for r in conn.execute("""
        SELECT breakageID, groupLeader, subject, courseSection, totalAmount, expectedPayDate
        FROM BreakageReport
        WHERE paid = 0 AND expectedPayDate IS NOT NULL AND TRIM(expectedPayDate) <> ''
    """):
        due = parse_day(r["expectedPayDate"])
        if due and due < today:
            out["breakages"].append({
                "id": r["breakageID"], "dueISO": due.isoformat(),
                "who": r["groupLeader"], "what": f'{r["subject"]} - breakage',
                "amount": r["totalAmount"], "due": r["expectedPayDate"],
                "days": (today - due).days,
            })

    for rows in out.values():
        rows.sort(key=lambda x: -x["days"])
    return out


@app.context_processor
def inject_notification_count():
    """Number shown on the Notifications button (superAdmin only)."""
    if session.get('role') != 'superAdmin' or 'userId' not in session:
        return {"notif_count": 0, "overdue_count": 0}
    try:
        conn = sqlite3.connect(DB_PATH, timeout=5)
        try:
            pending = conn.execute(
                "SELECT COUNT(*) FROM Users WHERE verified = 0 OR verified IS NULL").fetchone()[0]
            flagged = conn.execute("""
                SELECT COUNT(*) FROM (
                    SELECT Name FROM LoginAttempts
                    WHERE dismissed = 0 AND attemptedAt > datetime('now', '-1 day')
                    GROUP BY Name HAVING COUNT(*) >= ?)
            """, (MAX_ATTEMPTS,)).fetchone()[0]
            overdue = sum(len(v) for v in collect_overdue(conn).values())
        finally:
            conn.close()
    except sqlite3.Error:
        return {"notif_count": 0, "overdue_count": 0}
    return {"notif_count": pending + flagged + overdue, "overdue_count": overdue}


def log_attempt(name, result, user_id=None):
    now = datetime.now()

    # 1) SQLite history
    try:
        conn = sqlite3.connect(DB_PATH, timeout=5)
        try:
            conn.execute(
                "DELETE FROM LoginHistory WHERE attemptedAt < datetime('now', ?)",
                (f"-{HISTORY_KEEP_DAYS} days",)
            )
            conn.execute("""
                INSERT INTO LoginHistory (userId, Name, result, ip, userAgent)
                VALUES (?, ?, ?, ?, ?)
            """, (
                user_id,
                name or "",
                result,
                request.remote_addr,
                (request.headers.get("User-Agent") or "")[:255],
            ))
            conn.commit()
        finally:
            conn.close()
    except sqlite3.Error:
        app.logger.exception("Failed to write LoginHistory")

    # 2) text file (kept as before)
    line = f"{now:%Y-%m-%d %H:%M:%S} | {name} | {request.remote_addr} | {result}\n"
    try:
        with open(LOG_FILE, 'a', encoding='utf-8') as f:
            f.write(line)
    except OSError as e:
        print("Log write failed:", e)



## NOTIFICATION
@app.route('/notification')
@superadmin_required
def notification():
    conn = sqlite3.connect(DB_PATH, timeout=5)
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()

    cur.execute("""
        SELECT userId, Name, Status
        FROM Users
        WHERE verified = 0 OR verified IS NULL
    """)
    users = cur.fetchall()

    cur.execute("""
        SELECT Name,
               COUNT(*) AS attempts,
               MAX(attemptedAt) AS lastAttempt,
               MAX(ip) AS ip
        FROM LoginAttempts
        WHERE dismissed = 0
          AND attemptedAt > datetime('now', '-1 day')
        GROUP BY Name
        HAVING COUNT(*) >= ?
        ORDER BY lastAttempt DESC
    """, (MAX_ATTEMPTS,))
    flagged = cur.fetchall()

    # login history is only loaded for superAdmin; everyone else still gets
    # the normal notification page (pending users + flagged accounts)
    is_super = session.get('role') == 'superAdmin'
    active = ''
    rows = []
    stats = {}
    show_all = request.args.get('range') == 'all'   # "See All" -> older attempts too

    if is_super:
        active = (request.args.get('result') or '').upper()
        if active not in LOGIN_RESULTS:
            active = ''

        sql = """
            SELECT historyId, userId, Name, result, ip, userAgent,
                   datetime(attemptedAt, 'localtime') AS attemptedAt
            FROM LoginHistory
            WHERE 1 = 1
        """
        params = []
        if not show_all:
            sql += " AND attemptedAt > datetime('now', '-1 day')"
        if active:
            sql += " AND result = ?"
            params.append(active)
        sql += " ORDER BY historyId DESC LIMIT ?"
        params.append(500 if show_all else 200)

        cur.execute(sql, params)
        rows = cur.fetchall()

        cur.execute("""
            SELECT result, COUNT(*) AS n
            FROM LoginHistory
            WHERE attemptedAt > datetime('now', '-1 day')
            GROUP BY result
        """)
        stats = {r["result"]: r["n"] for r in cur.fetchall()}

    overdue = collect_overdue(conn)

    conn.close()
    return render_template(
        'notification.html',
        overdue=overdue,
        overdue_total=sum(len(v) for v in overdue.values()),
        users=users,
        flagged=flagged,
        is_super=is_super,
        rows=rows,
        stats=stats,
        active=active,
        show_all=show_all,
        keep_days=HISTORY_KEEP_DAYS,
        results=LOGIN_RESULTS
    )


@app.route('/verifyUser', methods=['POST'])
@superadmin_required
def verify_user():
    data = request.get_json()
    user_id = data.get('userId')

    conn = sqlite3.connect(DB_PATH, timeout=5)
    cur = conn.cursor()
    cur.execute("UPDATE Users SET verified = 1 WHERE userId = ?", (user_id,))
    conn.commit()
    conn.close()

    return jsonify({"success": True})

@app.route('/declineUser', methods=['POST'])
@superadmin_required
def decline_user():
    data = request.get_json()
    user_id = data.get('userId')

    conn = sqlite3.connect(DB_PATH, timeout=5)
    cur = conn.cursor()
    cur.execute("""
        DELETE FROM Users
        WHERE userId = ? AND (verified = 0 OR verified IS NULL)
    """, (user_id,))
    conn.commit()
    conn.close()

    return jsonify({"success": True})


## FAILED ATTEMPTS
MAX_ATTEMPTS = 5



@app.route('/login', methods=['POST'])
def login():

    data = request.get_json()

    username = data.get('username')
    password = str(data.get('password'))

    conn = sqlite3.connect(DB_PATH, timeout=5)
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()

    # remove old attempts so the table stays small
    cur.execute("DELETE FROM LoginAttempts WHERE attemptedAt < datetime('now', '-1 day')")

    # blocked if too many recent failures
    cur.execute("""
        SELECT COUNT(*) FROM LoginAttempts
        WHERE Name = ?
        AND attemptedAt > datetime('now', '-2 minutes')
    """, (username,))

    if cur.fetchone()[0] >= MAX_ATTEMPTS:
        conn.close()
        log_attempt(username, "BLOCKED")
        return jsonify({
            "success": False,
            "message": "Too many failed attempts. Account flagged for review."
        }), 429

    cur.execute("SELECT * FROM Users WHERE Name = ?", (username,))
    user = cur.fetchone()

    if user and check_password_hash(user["Password"], password):

        if user["verified"] != 1:
            conn.close()
            log_attempt(username, "NOT VERIFIED", user["UserID"])
            return jsonify({
                "success": False,
                "message": "Your account is not verified yet."
            }), 403

        # clear failed attempts on success
        cur.execute("DELETE FROM LoginAttempts WHERE Name = ?", (username,))
        conn.commit()
        conn.close()

        session['username'] = user['Name']
        session['role'] = user['Status']
        session['userId'] = user['UserID']

        log_attempt(username, "SUCCESS", user["UserID"])

        return jsonify({
            "success": True,
            "username": user['Name'],
            "role": user['Status'],
            "userId": user['UserID']
        })

    # failed login: record it
    cur.execute(
        "INSERT INTO LoginAttempts (Name, ip) VALUES (?, ?)",
        (username, request.remote_addr)
    )
    conn.commit()
    conn.close()

    log_attempt(username, "FAILED", user["UserID"] if user else None)

    return jsonify({
        "success": False,
        "message": "Invalid username or password."
    }), 401


@app.route('/dismissFlag', methods=['POST'])
@superadmin_required
def dismiss_flag():
    name = request.get_json().get('name')

    conn = sqlite3.connect(DB_PATH, timeout=5)
    cur = conn.cursor()
    cur.execute("DELETE FROM LoginAttempts WHERE Name = ?", (name,))
    conn.commit()
    conn.close()

    return jsonify({"success": True})


# ============================================================
# LOGIN HISTORY (permanent audit trail: success / failed / blocked)
# LoginAttempts above is only the short-lived lockout counter.
# ============================================================
HISTORY_KEEP_DAYS = 90
LOGIN_RESULTS = ("SUCCESS", "FAILED", "BLOCKED", "NOT VERIFIED")



# ============================================================
# RUN APP
# ============================================================


if __name__ == '__main__':
    app.run(
        debug=True,
        use_reloader=False
    )