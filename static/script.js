//global variable
let overlayTimer;
let borrowData = {};
let returningItems = [];
let codes = [];
let scanner;
let scannedItems = [];
let returnCodes = [];
let returnScanner;
let returnItems = [];
const promise = new Promise((resolve, reject) => {
  resolve("Done!");
});

//
// 
// <script>const curruser = {{ session['name']|tojson }};</script>
const curruser = "{{ session['name'] }}";


/* =========================================
   LOGIN / NAVIGATION
   ========================================= */

function togglePassword(){
    var p = document.getElementById("password");
    var t = document.querySelector(".toggle-pass");
    if(p.type === "password"){ p.type = "text"; t.textContent = "Hide"; }
    else { p.type = "password"; t.textContent = "Show"; }
}

/* Mobile menu toggle */
(function(){
    var btn = document.getElementById("menuBtn");
    var nav = document.getElementById("navLinks");
    if(!btn || !nav) return;
    btn.addEventListener("click", function(){
        var open = nav.classList.toggle("open");
        btn.setAttribute("aria-expanded", open ? "true" : "false");
    });
})();

function openForm(id) {
    document.getElementById(id).classList.add('show');
}

function closeForm(id) {
    document.getElementById(id).classList.remove('show');
}



// close when clicking outside the box
window.onclick = e => {
    if (e.target.classList.contains('modal')) e.target.classList.remove('show');
};  

function login() {
  let username = document.getElementById("username").value;
  let password = document.getElementById("password").value;

  if (!username || !password) {
    showNotice("Please fill in all fields.");
    return;
  }

 fetch("/login", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ username, password }),
})
  .then((res) => res.json())
  .then((data) => {
    if (data.success) {
      showNotice('Login successful!', 'success', { redirect: '/dashboard' });
    } else {
      showNotice(data.message, 'error');
    }
  })
  .catch(() => {
    showNotice('Something went wrong. Please try again.', 'error');
  });

}
// Only try to log in when the login fields actually exist on this page
document.addEventListener("keydown", function (event) {
  if (event.key === "Enter" && document.getElementById("username")) {
    login();
  }
});

function gotologin() {
  window.location.href = "/gotologin";
}

function logout() {
  window.location.href = "/logout";
}

function returning() {
  window.location.href = "/returning";
}

function gotoForms() {
  window.location.href = "/broken";
}

function modifyRecord(id) {
  window.location.href = "/modify/" + id;
}

function qrscan() {
  fetch("/qrscan");
}


/* =========================================
   BORROWING: MANUAL ADD
   ========================================= */

/* Manual Add: a searchable dropdown of every unit (name + code) */
let manualUnits = [];
let manualActive = -1;

async function openManualAdd() {
  const search = document.getElementById("manualSearch");
  search.value = "";
  openForm("manualAddModal");
  try {
    const res = await fetch("/borrowCodes");
    manualUnits = (await res.json()).codes || [];
  } catch {
    manualUnits = [];
    showNotice("Could not load the item list.");
  }
  renderManualOptions();
  search.focus();
}

function renderManualOptions() {
  const list = document.getElementById("manualOptions");
  const q = document.getElementById("manualSearch").value.trim().toLowerCase();
  list.innerHTML = "";
  manualActive = -1;

  const count = document.getElementById("manualCount");
  const row = (title, noteText, noteClass, code, detail) => {
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = title;
    const note = document.createElement("small");
    note.textContent = noteText;
    note.className = noteClass;
    li.append(name, note);
    if (detail) {
      // codes listed per status: ET001 Borrowed · ET002, ET003 Available
      li.style.flexWrap = "wrap";
      const d = document.createElement("div");
      d.className = "manual-detail";
      d.textContent = detail;
      li.appendChild(d);
    }
    if (code) {
      li.dataset.code = code;
      li.addEventListener("click", () => pickManualCode(code));
    } else {
      li.classList.add("disabled");
    }
    list.appendChild(li);
  };

  // a typed code that matches one unit exactly: that unit is the one to add
  const exact = q ? manualUnits.find((u) => u.code.toLowerCase() === q) : null;
  if (exact) {
    const added = codes.includes(exact.code);
    const ok = exact.available && !added;
    row(
      `${exact.type} — ${exact.code}`,
      added ? "Already added" : exact.available ? "Available – click to add" : "Unavailable – " + exact.status,
      added ? "tag-added" : exact.available ? "tag-ok" : "tag-no",
      ok ? exact.code : null,
    );
    if (count) count.textContent = "Code found.";
    return;
  }

  // otherwise: one line per item, with how many units are free
  const groups = new Map();
  manualUnits.forEach((u) => {
    if (q && !u.type.toLowerCase().includes(q) && !u.code.toLowerCase().includes(q)) return;
    if (!groups.has(u.type)) groups.set(u.type, { free: 0, bad: {}, byStatus: {} });
    const g = groups.get(u.type);
    if (u.available) g.free++;
    else g.bad[u.status] = (g.bad[u.status] || 0) + 1;
    const st = u.available ? "Available" : u.status;
    (g.byStatus[st] = g.byStatus[st] || []).push(u.code);
  });

  Array.from(groups.entries())
    .sort((a, b) => (b[1].free > 0) - (a[1].free > 0) || a[0].localeCompare(b[0]))
    .slice(0, 150)
    .forEach(([type, g]) => {
      const badTotal = Object.values(g.bad).reduce((x, y) => x + y, 0);
      const why = Object.entries(g.bad).map(([st, n]) => `${n} ${st.toLowerCase()}`).join(", ");
      const text = `${g.free} available` + (badTotal ? `, ${badTotal} unavailable (${why})` : "");
      const order = (st) => (st === "Available" ? 0 : st === "Borrowed" ? 1 : 2);
      const detail = Object.entries(g.byStatus)
        .sort((x, y) => order(x[0]) - order(y[0]) || x[0].localeCompare(y[0]))
        .map(([st, list]) => {
          const shown = list.slice(0, 12).join(", ");
          return `${shown}${list.length > 12 ? ` +${list.length - 12} more` : ""} ${st}`;
        })
        .join(" · ");
      row(type, text, g.free ? "tag-ok" : "tag-no", null, detail);
    });

  if (count) count.textContent = groups.size
    ? "Type the item code (from its QR label) to add that exact unit."
    : "";

  if (!groups.size) {
    const li = document.createElement("li");
    li.className = "disabled";
    li.textContent = "No matching item";
    list.appendChild(li);
  }
}

function pickManualCode(code) {
  if (codes.includes(code)) return;
  codes.push(code);
  closeForm("manualAddModal");
  loadBorrowItems();
}

document.addEventListener("input", (e) => {
  if (e.target.id === "manualSearch") renderManualOptions();
});

document.addEventListener("keydown", (e) => {
  if (e.target.id !== "manualSearch") return;
  const options = Array.from(document.querySelectorAll("#manualOptions li[data-code]"));
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (!options.length) return;
    manualActive = (manualActive + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
    options.forEach((o, i) => o.classList.toggle("active", i === manualActive));
    options[manualActive].scrollIntoView({ block: "nearest" });
  } else if (e.key === "Enter") {
    e.preventDefault();
    const pick = options[manualActive >= 0 ? manualActive : 0];
    if (pick) pickManualCode(pick.dataset.code);
  }
});

/* =========================================
   BORROWING: QR SCAN
   ========================================= */
function renderScannedList() {
  const list = document.getElementById("scannedList");
  if (!list) return;

  list.innerHTML = "";

  codes.forEach((code) => {
    const li = document.createElement("li");
    li.textContent = code;
    list.appendChild(li);
  });
}

// Label shown on top of the camera view
function showScanOverlay(text, isDuplicate = false) {
  const overlay = document.getElementById("scanOverlay");
  if (!overlay) return;

  overlay.textContent = text;
  overlay.classList.toggle("duplicate", isDuplicate);
  overlay.classList.add("show");

  clearTimeout(overlayTimer);
  overlayTimer = setTimeout(() => overlay.classList.remove("show"), 1500);
}

// Called every time the camera decodes a QR code
function onScanSuccess(decodedText) {
  const code = decodedText.trim().toUpperCase();
  if (!code) return;

  const feedback = document.getElementById("scanFeedback");
  const reader = document.getElementById("reader");

  if (codes.includes(code)) {
    if (feedback) feedback.textContent = `Already scanned: ${code}`;
    showScanOverlay(`Already scanned: ${code}`, true);
    return;
  }

  codes.push(code);
  console.log("CODES:", codes);

  if (feedback) feedback.textContent = `✔ Scanned: ${code}`;
  showScanOverlay(`✔ ${code}`);
  renderScannedList();

  // Flash the camera border green
  if (reader) {
    reader.classList.add("scan-hit");
    setTimeout(() => reader.classList.remove("scan-hit"), 400);
  }

  // Vibrate on phones that support it
  if (navigator.vibrate) navigator.vibrate(100);
}

async function startScanner() {
  if (scanner) return; // Prevent opening multiple scanners

  openForm("cameraForm");

  // Show anything already added (scanned earlier or via Manual Add)
  const feedback = document.getElementById("scanFeedback");
  if (feedback) feedback.textContent = "";
  renderScannedList();

  scanner = new Html5Qrcode("reader");

  try {
    
const scanConfig = {
  fps: 10,
  qrbox: (viewfinderWidth, viewfinderHeight) => {
    const size = Math.min(viewfinderWidth, viewfinderHeight, 300);
    return { width: size, height: size };
  }
};

try {
  await scanner.start({ facingMode: "environment" }, scanConfig, onScanSuccess, () => {});
} catch (firstError) {
  // laptops often have no rear camera: fall back to any camera
  const cameras = await Html5Qrcode.getCameras();
  if (!cameras.length) throw firstError;
  await scanner.start(cameras[0].id, scanConfig, onScanSuccess, () => {});
}


    console.log("Scanner started");
  } catch (error) {
    console.error("Camera error:", error);
    scanner = null;
    closeForm("cameraForm");
    showNotice(cameraErrorMessage(error), "Camera");
  }
}

async function stopScanner(afterStop) {
  
  if (scanner) {
    try {
      if (scanner.isScanning) {
        await scanner.stop();
      }

      scanner.clear();
      scanner = null;

      console.log("Scanner stopped");
    } catch (error) {
      console.error("Error stopping scanner:", error);
    }
  }

  closeForm("cameraForm");

  // Process scanned items only if there are codes
  if (codes.length > 0 && typeof afterStop === "function") {
    afterStop(codes);
  }
}

/* ---------- Borrower form: role rules ---------- */
const ROLE_TEXT = {
  Student: { id: "Student ID:", ph: "Enter student ID", note: "", section: "Course/Section:" },
  Teacher: { id: "Employee / Faculty ID (optional):", ph: "Leave blank if none",
             note: "Teachers do not need a student ID. If left blank, the system reuses this teacher's record or makes an ID (TCH-0001).",
             section: "Course/Section (if any):" },
  Others:  { id: "ID (optional):", ph: "Leave blank if none",
             note: "For visitors or staff. If left blank, the system makes an ID (OTH-0001).",
             section: "Course/Section (if any):" },
};

function applyRoleRules() {
  const role = document.getElementById("Role")?.value || "Student";
  const t = ROLE_TEXT[role] || ROLE_TEXT.Student;
  const idLabel = document.getElementById("idLabel");
  const idInput = document.getElementById("StudentID");
  if (idLabel) idLabel.textContent = t.id;
  if (idInput) idInput.placeholder = t.ph;
  const note = document.getElementById("roleNote");
  if (note) note.textContent = t.note;
  const sec = document.getElementById("sectionLabel");
  if (sec) sec.textContent = t.section;
}


function applyCheckRole() {
  const role = document.getElementById("checkRole").value;
  document.getElementById("checkIdLabel").textContent =
    role === "Student" ? "Student ID:" : "ID (leave blank if none):";
}

function collectBorrowData() {
  const val = (id) => (document.getElementById(id)?.value || "").trim();
  return {
    role: val("Role") || "Student",
    name: val("Name"),
    studentid: val("StudentID"),
    email: val("Email"),
    institute: val("Institute"),
    contact: val("Contact"),
    dateB: val("dateBorrowed"),
    dateR: val("dateReturn"),
    approvedBy: val("approvedBy"),
    remarks: val("remarks"),
    courseSection: val("CourseSection"),
    experimentNo: val("ExperimentNo"),
    groupNo: val("GroupNo"),
    title: val("BorrowTitle"),
    groupLeader: val("GroupLeader"),
    notedBy: val("notedBy"),
    receivedBy: val("receivedBy"),
    issuedBy: val("issuedBy"),
    members: Array.from(document.querySelectorAll('#borrowMembers input[name="member[]"]'))
      .map((i) => i.value.trim()).filter(Boolean),
    items: borrowData.items || [],
  };
}

// returns "" when fine, otherwise the message to show
function borrowFormProblem(d) {
  if (d.role === "Student" && !d.studentid) return "Please enter the student ID.";
  if (!d.name || !d.email || !d.institute || !d.contact || !d.approvedBy)
    return "Please insert the required information first.";
  if (!isValidName(d.name)) return "Name must contain letters only (no numbers or symbols).";
  if (!isValidPhone(d.contact)) return "Contact number must be numbers only: 11 digits, like 09123456789.";
  for (const [label, v] of [["Approved by", d.approvedBy], ["Noted by", d.notedBy],
                            ["Received by", d.receivedBy], ["Issued by", d.issuedBy]]) {
    if (v && !isValidName(v)) return `${label} must contain letters only.`;
  }
  if (!d.dateB || !d.dateR) return "Please enter the date borrowed and the date of return.";
  if (d.dateR < d.dateB) return "The return date cannot be before the date borrowed.";
  return "";
}

function loadBorrowItems() {
  fetch("/qrscan", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ codes: codes }),
  })
    .then((res) => res.json())
    .then((data) => {
      const itemBox = document.getElementById("itemBox");
      itemBox.innerHTML = "";

      // a wrong code must not stay in the list, or it blocks / pollutes the next try
      const missingSet = new Set((data.missing || []).map((c) => String(c).toUpperCase()));
      codes = codes.filter((c) => !missingSet.has(c));
      renderScannedList();

      const usable = [];
      const unavailable = [];
      data.items.forEach((item) => {
        if (String(item.Status || "").trim().toUpperCase() === "AVAILABLE") usable.push(item);
        else unavailable.push(`${item.Type} (${item.Code}) - ${item.Status}`);
      });

      codes = usable.map((i) => String(i.Code).trim().toUpperCase());   // only valid, available codes stay
      renderScannedList();

      usable.forEach((item) => {
        const div = document.createElement("div");
        div.classList.add("item");
        div.textContent = `${item.Type} with code ${item.Code}`;
        itemBox.appendChild(div);
      });

      borrowData = { items: usable };

      document.getElementById("confirmBtn").style.display = "block";

      const messages = [];
      if (unavailable.length) messages.push("Not available, left out: " + unavailable.join(", "));
      if (data.missing?.length) messages.push("Missing/Not on Database: " + data.missing.join(", "));
      if (messages.length) showNotice(messages.join("\n"));
    })
    .catch((error) => {
      console.error("Error loading items:", error);
      showNotice("Failed to load item details.");
    });
}

function qrscanform(codes) {
  loadBorrowItems();
}

function confirmborrow() {
  const data = collectBorrowData();   // always the current form values

  if (!data.items.length) {
    showNotice("Scan or add at least one item first.");
    return;
  }

  const problem = borrowFormProblem(data);
  if (problem) {
    showNotice(problem);
    return;
  }

  fetch("/confirmborrow", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  })
    .then(async (res) => {
      const text = await res.text();

      let result;

      try {
        result = JSON.parse(text);
      } catch {
        throw new Error(
          "Flask returned HTML instead of JSON. Check the Python terminal.",
        );
      }

      if (!res.ok) {
        throw new Error(result.error || "Borrowing failed");
      }

      return result;
    })
    .then((result) => {
      const idNote = result.borrowerID && result.borrowerID !== data.studentid
        ? ` Borrower ID: ${result.borrowerID}.` : "";
      showSuccess("Borrow recorded." + idNote, () => location.reload());
    })
    .catch((error) => {
      console.error("Confirm borrow error:", error);
      showNotice(error.message);
    });
}

function test() {
  let studentid = document.getElementById("StudentID").value;
  let name = document.getElementById("Name").value;
  let email = document.getElementById("Email").value;
  let institute = document.getElementById("Institute").value;
  let contact = document.getElementById("Contact").value;
  let dateB = document.getElementById("dateBorrowed").value;
  let dateR = document.getElementById("dateReturn").value;
  fetch("/test")
    .then((res) => res.json())
    .then((data) => {
      alert(
        JSON.stringify(data) +
          studentid +
          name +
          email +
          institute +
          contact +
          dateB +
          dateR,
      );
      showCButton();
    });
}

function showCButton() {
  document.getElementById("confirmBtn").style.display = "block";
}

function test1() {
  alert("Hello world");
}

//variable for borrowing
function borrowform() {
  let name = document.getElementById("Name").value;
  let email = document.getElementById("Email").value;
  let StudentID = document.getElementById("StudentID").value;
  let Institute = document.getElementById("Institute").value;
  let Conctact = document.getElementById("Contact").value;
  let dateB = document.getElementById("dateBorrowed").value;
  let dateR = document.getElementById("dateReturn").value;
  let timeB = document.getElementById("dateTimeBorrowed").value;
  let timeR = document.getElementById("dateTimeReturn").value;

  if (
    !name ||
    !email ||
    !StudentID ||
    !timeB ||
    !timeR ||
    !Institute ||
    !Conctact ||
    !dateB ||
    !dateR
  ) {
    alert("Please fill in all fields.");
    return;
  }
}

function borrowin() {
  let name = "";
}


/* =========================================
   MODALS
   ========================================= */

let modifyDirty = false; // true once an item was saved, so the list refreshes on close

function closeForm(formId) {
  document.getElementById(formId).style.display = "none";

  if (formId === "modifyForm" && modifyDirty) {
    modifyDirty = false;
    location.reload();
  }
}

const ITEM_STATUSES = [
  { value: "AVAILABLE", label: "Available" },
  { value: "BORROWED", label: "Borrowed" },
  { value: "BROKEN", label: "Broken" },
  { value: "FORFIX", label: "FORFIX" },
];

function normalizeStatus(status) {
  return String(status || "").toUpperCase().replace(/\s+/g, "");
}

function borrowerText(id, name) {
  if (id || name) {
    return (id ? id : "") + (id && name ? " - " : "") + (name ? name : "");
  }
  return "";
}

function setBorrowerCell(cell, status, id, name) {
  if (status !== "BORROWED") {
    cell.textContent = "-";
    return;
  }

  let text = borrowerText(id, name);
  cell.textContent = text ? text : "No borrower on record";
}

function renderModifyItems(items) {
  let body = document.getElementById("modifyItemsBody");
  body.innerHTML = "";

  if (!items.length) {
    let tr = document.createElement("tr");
    let td = document.createElement("td");
    td.colSpan = 5;
    td.textContent = "No items found.";
    tr.appendChild(td);
    body.appendChild(tr);
    return;
  }

  items.forEach((item) => {
    let status = normalizeStatus(item.Status);
    let tr = document.createElement("tr");
    tr.dataset.itemId = item.ItemID;
    tr.dataset.borrowerId = item.BorrowerID || "";
    tr.dataset.borrowerName = item.BorrowerName || "";

    // Code
    let tdCode = document.createElement("td");
    tdCode.textContent = item.Code;

    // Status dropdown
    let tdStatus = document.createElement("td");
    let select = document.createElement("select");
    select.className = "modify-status";

    ITEM_STATUSES.forEach((opt) => {
      let o = document.createElement("option");
      o.value = opt.value;
      o.textContent = opt.label;
      select.appendChild(o);
    });

    // keep unknown legacy statuses visible instead of silently changing them
    if (!ITEM_STATUSES.some((opt) => opt.value === status)) {
      let o = document.createElement("option");
      o.value = status;
      o.textContent = item.Status || "(none)";
      select.appendChild(o);
    }

    select.value = status;
    tdStatus.appendChild(select);

    // Borrower (ID + name) shown when borrowed
    let tdBorrower = document.createElement("td");
    tdBorrower.className = "modify-borrower";
    setBorrowerCell(tdBorrower, status, item.BorrowerID, item.BorrowerName);

    // Remarks
    let tdRemarks = document.createElement("td");
    let remarks = document.createElement("input");
    remarks.type = "text";
    remarks.className = "modify-remarks";
    remarks.placeholder = "Add remarks...";
    remarks.value = item.Remarks || "";
    tdRemarks.appendChild(remarks);

    // Save
    let tdAction = document.createElement("td");
    let btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "Save";
    btn.onclick = () => saveItemChanges(tr, btn);
    tdAction.appendChild(btn);

    tr.append(tdCode, tdStatus, tdBorrower, tdRemarks, tdAction);
    body.appendChild(tr);
  });
}

function saveItemChanges(tr, btn) {
  let status = tr.querySelector(".modify-status").value;
  let remarks = tr.querySelector(".modify-remarks").value;

  btn.disabled = true;
  btn.textContent = "Saving...";

  fetch("/updateItem", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      itemId: tr.dataset.itemId,
      status: status,
      remarks: remarks,
    }),
  })
    .then((res) => res.json())
    .then((data) => {
      if (!data.success) {
        alert(data.message || "Failed to save changes.");
        btn.textContent = "Save";
        return;
      }

      modifyDirty = true;
      setBorrowerCell(
        tr.querySelector(".modify-borrower"),
        data.status,
        tr.dataset.borrowerId,
        tr.dataset.borrowerName,
      );
      btn.textContent = "Saved";
      setTimeout(() => (btn.textContent = "Save"), 1500);
    })
    .catch(() => {
      alert("Failed to save changes.");
      btn.textContent = "Save";
    })
    .finally(() => {
      btn.disabled = false;
    });
}

function openForm(formId, itemId) {
  document.getElementById(formId).style.display = "block";

  if (itemId) {
    fetch("/getItem", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ itemId: itemId }),
    })
      .then((res) => res.json())
      .then((data) => {
        if (!data.item) {
          alert(data.error || "Could not load item.");
          return;
        }

        document.getElementById("Type").textContent = data.item.Type;
        document.getElementById("Category").textContent = data.item.Category;
        document.getElementById("Class").textContent = data.item.Class;

        renderModifyItems(data.items || []);
      });
  }
}

/* DEFAULT BORROW FORM DATES (borrowed = today, return = +7 days) */
document.addEventListener("DOMContentLoaded", function () {
  let now = new Date();
  let returnDate = new Date();
  returnDate.setDate(returnDate.getDate() + 7);

  let dateBorrowed = document.getElementById("dateBorrowed");
  let dateReturn = document.getElementById("dateReturn");
  let dateTimeBorrowed = document.getElementById("dateTimeBorrowed");

  if (dateBorrowed && !dateBorrowed.value) dateBorrowed.value = localISO(now);
  if (dateReturn && !dateReturn.value) dateReturn.value = localISO(returnDate);
  if (dateTimeBorrowed) dateTimeBorrowed.value = now.toTimeString().slice(0, 5);

  applyRoleRules();
});

function qrmaker() {
  fetch("/qrmaker", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ category: category, type: type }),
  });
}


/* =========================================
   RETURNING
   ========================================= */

function ItemReturning(items) {
  let html = "";

  items.forEach((item) => {
    html += `
            <div class="item">
                ${item.Type} borrowed by ${item.BorrowerName}
            </div>
        `;
  });

  document.getElementById("itemBox").innerHTML = html;
}

/* Manual: type a code, show who borrowed it, then Confirm Return */
function manualFind() {
  const code = document.getElementById("code").value.trim().toUpperCase();
  if (!code) {
    showNotice("Enter the item code.");
    return;
  }
  returnCodes = [code];
  confirmreturn("manualItemBox");
}

/* Called by stopScanner(returnScanDone) after the camera pop-up closes */
function returnScanDone(scanned) {
  returnCodes = Array.from(new Set((scanned || []).map((c) => String(c).trim().toUpperCase())));
  if (!returnCodes.length) {
    showNotice("Please scan at least one item first.");
    return;
  }
  confirmreturn();
}

function updateReturn() {
  if (!returnItems.length) {
    showNotice("Scan at least one item first.");
    return;
  }

  fetch("/updatereturn", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items: returnItems }),
  })
    .then((res) => res.json())
    .then((data) => {
      if (data.success === false) {
        showNotice(data.message || "Could not confirm the return.");
        return;
      }
      showSuccess(data.message || "Items returned.", () => location.reload());
    })
    .catch(() => showNotice("Request failed."));
}

/* Shows each borrower once, with everything they are returning */
function renderReturnItems(box, items) {
  box.innerHTML = "";
  if (!items.length) {
    const p = document.createElement("p");
    p.style.opacity = ".6";
    p.textContent = "No borrowed item found for that code.";
    box.appendChild(p);
    return;
  }

  const byPerson = new Map();
  items.forEach((i) => {
    const key = i.SchoolID + "|" + i.BorrowerName;
    if (!byPerson.has(key)) byPerson.set(key, { who: i, list: [] });
    byPerson.get(key).list.push(i);
  });

  byPerson.forEach(({ who, list }) => {
    const div = document.createElement("div");
    div.classList.add("item");
    const head = document.createElement("strong");
    head.textContent = `${who.BorrowerName} (${who.SchoolID})`;
    div.appendChild(head);
    list.forEach((i) => {
      const line = document.createElement("div");
      line.textContent = `${i.Type} - ${i.Code}`;
      div.appendChild(line);
    });
    box.appendChild(div);
  });
}

function confirmreturn(boxId = "returnItemBox") {
  fetch("/confirmreturn", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ codes: returnCodes }),
  })
    .then((res) => res.json())
    .then((data) => {
      returnItems = data.items || [];
      const gone = new Set((data.missing || []).map((c) => String(c).toUpperCase()));
      returnCodes = returnCodes.filter((c) => !gone.has(c));
      codes = codes.filter((c) => !gone.has(c));   // wrong codes don't carry into the next scan
      renderReturnItems(document.getElementById(boxId), returnItems);

      if (data.missing && data.missing.length && returnItems.length)
        showNotice("Not currently borrowed: " + data.missing.join(", "));
    })
    .catch(() => showNotice("Could not load the scanned items."));
}
// remove item for retrinign
async function removeRecord(table, id, rowEl) {
  if (!confirm("Are you sure you want to remove this record? This cannot be undone.")) return;

  try {
    const res = await fetch(`/api/${table}/${encodeURIComponent(id)}`, { method: "DELETE" });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); }
    catch { alert(`Server returned ${res.status} ${res.statusText} (not JSON). Check the Flask console and that the /api/${table}/<id> route exists.`); return; }

    if (!res.ok || !data.success) {
      alert(data.error || data.message || "Failed to remove record.");
      return;
    }
    if (rowEl) rowEl.remove();
    else location.reload();
  } catch (err) {
    alert("Network error: " + err.message);
  }
}

document.addEventListener("click", (e) => {
  const btn = e.target.closest(".btn-remove");
  if (!btn) return;
  removeRecord(btn.dataset.table, btn.dataset.id, btn.closest("tr"));
});



// ---------- Returning page: Action dropdown (Returned / Breakage report) ----------
let currentBreakageLogId = null;

async function postReturnAction(url, payload) {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload || {}),
    });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); }
    catch { alert(`Server returned ${res.status} (not JSON). Check the Flask console.`); return null; }

    if (!res.ok || !data.success) {
      alert(data.error || data.message || "Request failed.");
      return null;
    }
    return data;
  } catch (err) {
    alert("Network error: " + err.message);
    return null;
  }
}

async function handleReturnAction(select) {
  const action = select.value;
  if (!action) return;

  const logId = select.dataset.logId;

  if (action === "returned") {
    if (!confirm(`Mark ${select.dataset.item} as returned in good condition?`)) {
      select.value = "";
      return;
    }
    const data = await postReturnAction(`/api/logs/${encodeURIComponent(logId)}/return`);
    if (data) location.reload();
    else select.value = "";
    return;
  }

  if (action === "breakage") {
    currentBreakageLogId = logId;
    document.getElementById("bkItem").value = select.dataset.item;
    document.getElementById("bkBorrower").value = select.dataset.borrower;
    document.getElementById("bkSubject").value = "";
    document.getElementById("bkInstructor").value = "";
    document.getElementById("bkCourse").value = select.dataset.course || "";
    document.getElementById("bkCost").value = "0";
    const pd = new Date(); pd.setDate(pd.getDate() + 7);
    document.getElementById("bkPayDate").value = localISO(pd);
    document.getElementById("bkRemarks").value = "";
    select.value = "";            // reset so cancelling leaves the row untouched
    openForm("breakageReturnForm");
  }
}

async function submitBreakageReturn() {
  const subject = document.getElementById("bkSubject").value.trim();
  const instructor = document.getElementById("bkInstructor").value.trim();

  if (!subject || !instructor) {
    showNotice("Please fill in the subject and instructor.");
    return;
  }
  if (!isValidName(instructor)) {
    showNotice("Instructor name must contain letters only.");
    return;
  }
  if (!currentBreakageLogId) return;

  const data = await postReturnAction(
    `/api/logs/${encodeURIComponent(currentBreakageLogId)}/breakage`,
    {
      subject,
      instructor,
      courseSection: document.getElementById("bkCourse").value.trim(),
      unitCost: document.getElementById("bkCost").value,
      expectedPayDate: document.getElementById("bkPayDate").value,
      remarks: document.getElementById("bkRemarks").value.trim(),
    }
  );

  if (data) {
    showSuccess("Item returned and breakage report filed.", () => location.reload());
  }
}


/* =========================================
   MATERIAL STOCK: counts + "who has it?" popup
   (reservation form + inventory tables on /borrow)
   ========================================= */
function stockEsc(v) {
  const d = document.createElement("div");
  d.textContent = v == null ? "" : String(v);
  return d.innerHTML;
}

async function fetchMaterialStock(name) {
  try {
    const res = await fetch("/api/materialStock?name=" + encodeURIComponent(name));
    const data = await res.json();
    return res.ok && data.success ? data : null;
  } catch (err) {
    console.error("Stock lookup failed:", err);
    return null;
  }
}

function renderStockPopup(s) {
  document.getElementById("stockTitle").textContent =
    s.available > 0 ? `${s.name}` : `${s.name} — none available`;

  document.getElementById("stockSummary").innerHTML = `
    <span class="stock-chip ${s.available ? "" : "bad"}">Available: ${s.available}</span>
    <span class="stock-chip">Broken: ${s.broken}</span>
    <span class="stock-chip">Borrowed: ${s.borrowed}</span>
    <span class="stock-chip">Other: ${s.other - s.borrowed}</span>
    <span class="stock-chip">Total: ${s.total}</span>`;

  const body = document.getElementById("stockBody");
  if (!s.outstanding.length) {
    body.innerHTML = `<p>No unreturned borrow records for this item. The remaining units are
      broken or under repair.</p>`;
    return;
  }

  const rows = s.outstanding.map((o) => {
    const status = o.overdue
      ? `<span class="tag-overdue">Overdue ${o.daysOverdue} day${o.daysOverdue === 1 ? "" : "s"}</span>`
      : `<span class="tag-ontime">Not yet due</span>`;
    return `<tr>
      <td>${stockEsc(o.borrowerName)}</td>
      <td>${stockEsc(o.schoolID)}</td>
      <td>${stockEsc(o.contact)}</td>
      <td>${stockEsc(o.department)}</td>
      <td>${stockEsc(o.itemCode)}</td>
      <td>${stockEsc(o.dateBorrowed)}</td>
      <td>${stockEsc(o.dueDate)}</td>
      <td>${status}</td>
      <td>${stockEsc(o.approvedBy)}</td>
    </tr>`;
  }).join("");

  body.innerHTML = `
    <p>${s.outstanding.length} unit${s.outstanding.length === 1 ? " is" : "s are"} still out.
       Earliest due date first.</p>
    <table>
      <thead><tr>
        <th>Borrower</th><th>Student ID</th><th>Contact</th><th>Institute</th>
        <th>Item code</th><th>Date borrowed</th><th>Due date</th><th>Status</th><th>Approved by</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

async function showStockPopup(name, prefetched) {
  const s = prefetched || (await fetchMaterialStock(name));
  if (!s || !s.found) {
    alert("Could not load stock details for this item.");
    return;
  }
  renderStockPopup(s);
  document.getElementById("stockModal").style.display = "flex";
}

function closeStockPopup() {
  document.getElementById("stockModal").style.display = "none";
}

/* ---- Reservation form: stock line under each item input ---- */
function stockLineFor(input) {
  if (!input._stockEl) {
    const el = document.createElement("div");
    el.className = "stock-line";
    el.style.display = "none";
    input.insertAdjacentElement("afterend", el);
    input._stockEl = el;
  }
  return input._stockEl;
}

async function updateItemStock(input) {
  const name = input.value.trim();
  const line = stockLineFor(input);
  if (!name) { line.style.display = "none"; input._stockShown = null; return; }

  const seq = (input._stockSeq = (input._stockSeq || 0) + 1);
  const s = await fetchMaterialStock(name);
  if (seq !== input._stockSeq) return;               // newer lookup is running
  if (!s || !s.found) { line.style.display = "none"; return; }

  const parts = `Available: ${s.available} · Broken: ${s.broken} · Others: ${s.other}`;
  line.style.display = "block";

  if (s.available > 0) {
    line.className = "stock-line ok";
    line.textContent = parts;
    input._stockShown = null;
    return;
  }

  line.className = "stock-line none";
  line.textContent = `None available — ${parts} `;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = "Who has it?";
  btn.onclick = () => showStockPopup(s.name, s);
  line.appendChild(btn);

  // pop up once per chosen material
  if (input._stockShown !== s.name.toUpperCase()) {
    input._stockShown = s.name.toUpperCase();
    showStockPopup(s.name, s);
  }
}

document.addEventListener("input", (e) => {
  const input = e.target;
  if (!(input instanceof HTMLInputElement) || input.name !== "item[]") return;
  if (!input.closest("#reservationForm")) return;
  clearTimeout(input._stockTimer);
  input._stockTimer = setTimeout(() => updateItemStock(input), 450);
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    const m = document.getElementById("stockModal");
    if (m && m.style.display === "flex") closeStockPopup();
  }
});


/* ---------- Returning page: sort the records ---------- */
function sortReturnRecords(mode) {
  const tbody = document.getElementById("returnTable");
  if (!tbody) return;

  const num = (row, key) => Number(row.dataset[key]) || 0;
  const stateRank = { overdue: 0, pending: 1, returned: 2 };

  const compare = {
    default: (a, b) => {
      const ra = stateRank[a.dataset.state], rb = stateRank[b.dataset.state];
      if (ra !== rb) return ra - rb;
      if (ra === 0) return num(b, "days") - num(a, "days") || num(a, "due") - num(b, "due");
      if (ra === 1) return num(a, "due") - num(b, "due");
      return num(b, "returned") - num(a, "returned") || num(b, "logid") - num(a, "logid");
    },
    borrowedDesc: (a, b) => num(b, "borrowed") - num(a, "borrowed") || num(b, "logid") - num(a, "logid"),
    borrowedAsc:  (a, b) => num(a, "borrowed") - num(b, "borrowed") || num(a, "logid") - num(b, "logid"),
    dueAsc:       (a, b) => num(a, "due") - num(b, "due"),
    nameAsc:      (a, b) => (a.dataset.name || "").localeCompare(b.dataset.name || ""),
  }[mode] || null;
  if (!compare) return;

  const rows = Array.from(tbody.querySelectorAll("tr.data-row"));
  rows.sort(compare).forEach((row) => tbody.appendChild(row));

  // keep whatever view the user was in: search, "See All", or first 10
  const search = document.getElementById("logSearch");
  const button = document.getElementById("seeAllRtrnBtn");
  if (search && search.value.trim() !== "") {
    searchLog();
  } else if (!button || button.textContent.trim() !== "See Less") {
    hideExtraRows("returnTableMain", "seeAllRtrnBtn", 10);
  }
}


//item box for borrowing
function loadItems() {
  fetch("/items")
    .then((res) => res.json())
    .then((data) => {
      let html = "";

      data.items.forEach((item) => {
        html += `
        <div class="item">
           ${item.Type} with code ${item.Code}
        </div>
    `;
      });
    });
}


/* =========================================
   CAMERA (PHOTOS)
   ========================================= */

const video = document.getElementById("camera");
const canvas = document.getElementById("canvas");
const preview = document.getElementById("preview");
const photoModal = document.getElementById("photoModal");

let photos = [];
let imageData = "";

/* OPEN CAMERA */
if (video && canvas && preview && photoModal) {
  if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
    navigator.mediaDevices
      .getUserMedia({
        video: true,
      })
      .then((stream) => {
        video.srcObject = stream;
      })
      .catch((error) => {
        console.error("Camera error:", error);

        if (error.name === "NotAllowedError") {
          alert(
            "Camera access was denied. Please allow camera access in your browser settings.",
          );
        } else if (error.name === "NotFoundError") {
          alert("No camera was found on this device.");
        } else if (error.name === "NotReadableError") {
          alert("The camera is already being used by another application.");
        } else {
          alert("Unable to access the camera.");
        }
      });
  } else {
    alert("Camera is not supported by this browser.");
  }
}

/* TAKE PHOTO */
function takePhoto() {
  if (!video || !canvas || !preview || !photoModal) {
    return;
  }

  const ctx = canvas.getContext("2d");

  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;

  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

  const image = canvas.toDataURL("image/jpeg");

  /* Save photo */
  photos.push(image);

  /* Show the captured photo in the center */
  preview.src = image;

  photoModal.style.display = "flex";
}

/* REMOVE PHOTO */
function removePhoto() {
  /* Remove the most recent photo */
  photos.pop();

  /* Clear preview */
  preview.src = "";

  /* Close popup */
  photoModal.style.display = "none";
}

/* CONFIRM PHOTO */
function confirmPhoto() {
  if (photos.length === 0) {
    alert("Please take a photo first.");
    return;
  }

  fetch("/savephotos", {
    method: "POST",

    headers: {
      "Content-Type": "application/json",
    },

    body: JSON.stringify({
      images: photos,
    }),
  })
    .then((res) => res.json())
    .then((data) => {
      alert(data.message);

      /* Close popup */
      photoModal.style.display = "none";

      /* Clear preview */
      preview.src = "";

      /* Clear photos after successful save */
      photos = [];
    })
    .catch((error) => {
      console.error("Upload error:", error);

      alert("An error occurred while saving the photo.");
    });
}

/* CLOSE PHOTO MODAL */
function closePhotoModal() {
  photoModal.style.display = "none";
}


/* =========================================
   ACCOUNTS
   ========================================= */

function confirmCreate() {
  let name = document.getElementById("createName").value;
  let password = document.getElementById("createPassword").value;

  name = name.trim();

  if (!name || !password) {
    showNotice("Please fill in all fields.");
    return;
  }

  if (!isValidName(name)) {
    showNotice("Name must contain letters only (no numbers or symbols).");
    return;
  }

  if (password.length < 8) {
    showNotice("Password must be at least 8 characters.");
    return;
  }

  if (!/[A-Z]/.test(password)) {
    showNotice("Password must contain a capital letter.");
    return;
  }

  if (!/[^A-Za-z0-9]/.test(password)) {
    showNotice("Password must contain a special character.");
    return;
  }
  fetch("/createUser", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ name, password }),
  })
    .then((res) => res.json())
    .then((data) => {
      if (data.success) {
        document.getElementById("createName").value = "";
        document.getElementById("createPassword").value = "";
        closeForm("createAccount");
        showSuccess(data.message || "User created successfully", () => {
          if (document.getElementById("username")) return;   // login page: stay
          window.location.href = "/dashboard";
        });
      } else {
        showNotice(data.message || "Could not create the account.");   // e.g. username already taken
      }
    })
    .catch(() => showNotice("Something went wrong. Please try again."));
}

function checkID() {
  const role = document.getElementById("checkRole").value;
  const studentID = document.getElementById("studentID").value.trim();

  if (role === "Student" && studentID === "") {
    showNotice("Please enter the student ID.");
    return;
  }

  const openBorrow = (data) => {
    document.getElementById("checkID").style.display = "none";
    document.getElementById("borrowForm").style.display = "block";

    document.getElementById("Role").value = (data && data.role) || role;
    applyRoleRules();
    document.getElementById("StudentID").value = studentID;

    const set = (id, v) => { document.getElementById(id).value = v || ""; };
    set("Name", data ? data.name : "");
    set("Email", data ? data.email : "");
    set("Institute", data ? data.department : "");
    set("Contact", data ? data.contact : "");
    if (data && data.approvedBy) set("approvedBy", data.approvedBy);
  };

  // no ID (teacher / others): go straight to the form
  if (!studentID) {
    openBorrow(null);
    return;
  }

  fetch(`/get_student/${encodeURIComponent(studentID)}`)
    .then((response) => response.json())
    .then((data) => openBorrow(data.success ? data : null))
    .catch((error) => {
      console.error("Error:", error);
      openBorrow(null);
    });
}

//manage account
function manageAccount() {
  fetch("/manageAccount")
    .then((response) => response.json())
    .then((data) => {
      if (!data.success) {
        alert("Failed to load accounts.");
        return;
      }

      const tbody = document.getElementById("accountTableBody");
      tbody.innerHTML = "";

      data.users.forEach((user) => {
        const row = document.createElement("tr");
        row.innerHTML = `
                    <td>${user.UserID}</td>
                    <td>${user.Name}</td>
                    <td>${user.Status}</td>
                    <td><button onclick="openUserDetails('${user.UserID}')">Manage</button></td>
                `;
        tbody.appendChild(row);
      });

      openForm("manageAccount");
    })
    .catch((error) => console.error(error));
}

function openUserDetails(userID) {
  fetch(`/get_user/${userID}`)
    .then((response) => response.json())
    .then((data) => {
      if (data.success) {
        document.getElementById("userID").value = data.userID;
        document.getElementById("userName").value = data.name;
        document.getElementById("userStatus").value = data.status;

        openForm("manageUserDetails");
      } else {
        alert("User not found.");
      }
    })
    .catch((error) => console.error(error));
}

function saveUserChanges() {
  const payload = {
    userID: document.getElementById("userID").value,
    name: document.getElementById("userName").value,
    password: document.getElementById("userPassword").value,
    status: document.getElementById("userStatus").value,
  };

  const password = payload.password;

  // Validate only when a new password was typed (empty = keep current)
  if (password) {
    if (password.length < 8) {
      alert("Password must be at least 8 characters.");
      return;
    }

    if (!/[A-Z]/.test(password)) {
      alert("Password must contain a capital letter.");
      return;
    }

    if (!/[^A-Za-z0-9]/.test(password)) {
      alert("Password must contain a special character.");
      return;
    }
  }

  // FIX: this request used to live in the `else` branch, so changing a
  // password never saved. It now runs in both cases.
  fetch(`/update_user/${payload.userID}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
    .then((response) => response.json())
    .then((data) => {
      if (data.success) {
        alert("User updated.");
        closeForm("manageUserDetails");
        manageAccount();
      } else {
        alert("Update failed.");
      }
    })
    .catch((error) => console.error(error));
}

function deleteUser() {
  let userID = document.getElementById("userID").value;

  let confirmation = confirm("Are you sure you want to delete this user?");

  if (!confirmation) {
    return;
  }

  fetch(`/deleteUser/${userID}`, {
    method: "POST",
  })
    .then((res) => res.json())
    .then((data) => {
      alert(data.message);

      if (data.success) {
        location.reload();
      }
    })
    .catch((error) => {
      console.log(error);
    });
}


/* =========================================================
   LABORATORY INVENTORY SEARCH
   ========================================================= */

function searchInventory() {
  const searchInput = document
    .getElementById("inventorySearch")
    .value.toLowerCase()
    .trim();

  const categories = document.querySelectorAll(".inventory-category");

  let totalMatches = 0;

  categories.forEach(function (category) {
    const rows = category.querySelectorAll(".inventory-table tbody tr");

    /*
     * Match the search term against the category header too
     * (e.g. "Toxic Chemicals"). Emoji/symbols are stripped first.
     */
    const headerElement = category.querySelector(".category-header h3");

    const categoryName = headerElement
      ? headerElement.textContent
          .replace(/[^\p{L}\p{N}\s]/gu, "")
          .toLowerCase()
          .trim()
      : "";

    const categoryHeaderMatches =
      searchInput !== "" && categoryName.includes(searchInput);

    let categoryMatches = 0;

    rows.forEach(function (row) {
      const itemName = (
        row.querySelector("td:first-child").textContent + " " +
        (row.querySelector(".item-codes")?.textContent || "")
      ).toLowerCase().trim();

      if (itemName.includes(searchInput) || categoryHeaderMatches) {
        row.style.display = "";
        categoryMatches++;
        totalMatches++;
      } else {
        row.style.display = "none";
      }
    });

    category.style.display = categoryMatches === 0 ? "none" : "";

    const countElement = category.querySelector(".category-visible-count");

    if (countElement) {
      countElement.textContent = categoryMatches;
    }
  });

  const noResult = document.getElementById("noInventoryResult");
  const searchResult = document.getElementById("searchResult");

  /* EMPTY SEARCH: reset everything */
  if (searchInput === "") {
    categories.forEach(function (category) {
      category.style.display = "";

      const rows = category.querySelectorAll(".inventory-table tbody tr");

      rows.forEach(function (row) {
        row.style.display = "";
      });

      const countElement = category.querySelector(".category-visible-count");

      if (countElement) {
        countElement.textContent = rows.length;
      }
    });

    searchResult.innerHTML = "Showing all laboratory inventory items.";
    noResult.style.display = "none";

    return;
  }

  /* DISPLAY SEARCH RESULTS */
  if (totalMatches > 0) {
    searchResult.innerHTML =
      "Found <strong>" +
      totalMatches +
      "</strong> matching item" +
      (totalMatches !== 1 ? "s" : "") +
      ".";

    noResult.style.display = "none";
  } else {
    searchResult.innerHTML =
      'No inventory items match <strong>"' + searchInput + '"</strong>.';

    noResult.style.display = "block";
  }
}


/* =========================================================
   SEARCH FOR LOG
   Works with the new paginated table (#returnTableMain) and
   falls back to the old table (#returnTable) if that's what
   the page has.
   ========================================================= */

function searchLog() {
  const input = document.getElementById("logSearch");
  if (!input) return;

  const search = input.value.toLowerCase().trim();
  const mainTable = document.getElementById("returnTableMain");

  if (mainTable) {
    if (search === "") {
      // Restore the "first N rows only" view and the See All button
      hideExtraRows("returnTableMain", "seeAllRtrnBtn", 10);
      return;
    }

    mainTable.querySelectorAll("tbody tr.data-row").forEach((row) => {
      row.hidden = !row.textContent.toLowerCase().includes(search);
    });
    return;
  }

  // Legacy table
  document.querySelectorAll("#returnTable tr").forEach((row) => {
    row.style.display = row.textContent.toLowerCase().includes(search)
      ? ""
      : "none";
  });
}


/* MASK EMAIL */
function maskEmail(email) {
  let newemail;
  let last = email.slice(email.indexOf("@") - 1);
  let middle = "*".repeat(email.slice(1, email.indexOf("@") - 1).length);
  let first = email.slice(0, 1);
  return (newemail = first + middle + last);
}


/* =========================================================
   ADD INPUT (dynamic item fields)
   ========================================================= */

function addInput(divID, type, name, id, placeholder, size = "315px", thenWhere, listId) {
  const container = document.getElementById(divID);

  const input = document.createElement("input");
  input.type = type;
  input.name = name;
  input.id = id + (container.querySelectorAll("input").length + 1);
  input.style.width = size;
  if (listId) input.setAttribute("list", listId);   // name suggestions
  input.placeholder =
    placeholder + (container.querySelectorAll("input").length + 1);

  container.appendChild(input);
  
  if (thenWhere) {
    thenWhere();
  }
}




/* =========================================
   REQUISITION SLIP: extra item rows + print
   ========================================= */

/* ---- Materials dropdown: availability + item code (manual or QR) ---- */

function materialLabel(m) {
  if (m.available > 0) {
    return m.borrowed > 0
      ? `${m.name} — ${m.available} available, ${m.borrowed} borrowed`
      : `${m.name} — ${m.available} available`;
  }
  return m.borrowed > 0
    ? `${m.name} — Borrowed (none available)`
    : `${m.name} — Unavailable`;
}

// Searchable material picker. Every material is listed; the ones with
// nothing available are greyed out and can't be chosen.
function initMaterialCombo(row) {
  const search = row.querySelector(".req-material-search");
  const hidden = row.querySelector(".req-material");   // holds the chosen material (name="itemName")
  const list = row.querySelector(".req-options");
  let active = -1;

  const materials = () => window.REQ_MATERIALS || [];
  const enabledItems = () =>
    Array.from(list.querySelectorAll("li[data-name]:not(.disabled)"));

  function render(filter) {
    const q = filter.trim().toLowerCase();
    const matches = materials().filter((m) => m.name.toLowerCase().includes(q));

    list.innerHTML = "";
    active = -1;

    matches.forEach((m) => {
      const li = document.createElement("li");
      li.textContent = materialLabel(m);
      li.dataset.name = m.name;
      if (m.available <= 0) {
        li.className = "disabled";
        li.setAttribute("aria-disabled", "true");
      }
      list.appendChild(li);
    });

    if (matches.length === 0) {
      const li = document.createElement("li");
      li.className = "disabled";
      li.textContent = "No matching material";
      list.appendChild(li);
    }
  }

  const isOpen = () => list.style.display === "block";

  // While open the list is moved up to the modal itself and positioned with fixed
  // coordinates, so the table / form wrapper can't clip it, and it still sits
  // inside the modal's own stacking layer (not behind it).
  const combo = search.closest(".req-combo");
  const host = search.closest(".modal") || document.body;

  function position() {
    const r = search.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const flip = below < 140 && above > below;       // not enough room underneath

    list.style.left = r.left + "px";
    list.style.width = r.width + "px";
    list.style.maxHeight = Math.max(100, Math.min(220, flip ? above : below)) + "px";

    if (flip) {
      list.style.top = "auto";
      list.style.bottom = (window.innerHeight - r.top + 2) + "px";
    } else {
      list.style.bottom = "auto";
      list.style.top = (r.bottom + 2) + "px";
    }
  }

  function open() {
    render(hidden.value ? "" : search.value);   // after a pick, show everything again
    if (list.parentNode !== host) host.appendChild(list);
    list.style.display = "block";
    position();
    window.addEventListener("scroll", position, true);   // the modal scrolls, not the window
    window.addEventListener("resize", position);
  }

  function close() {
    list.style.display = "none";
    window.removeEventListener("scroll", position, true);
    window.removeEventListener("resize", position);
    if (combo && list.parentNode !== combo) combo.appendChild(list);
  }

  function choose(name) {
    hidden.value = name;
    search.value = name;
    close();
    onMaterialChange(row);
  }

  function highlight(index) {
    const items = enabledItems();
    items.forEach((li) => li.classList.remove("active"));
    if (!items.length) return;

    active = (index + items.length) % items.length;
    items[active].classList.add("active");
    items[active].scrollIntoView({ block: "nearest" });
  }

  search.addEventListener("focus", open);
  search.addEventListener("click", () => { if (!isOpen()) open(); });

  // typing after a pick means "change material": clear it and the codes
  search.addEventListener("input", () => {
    if (hidden.value) {
      hidden.value = "";
      onMaterialChange(row);
    }
    open();
  });

  search.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!isOpen()) open();
      highlight(active + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!isOpen()) open();
      highlight(active - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();                       // never submit the slip from here
      const items = enabledItems();
      const pick = active >= 0 ? items[active] : (items.length === 1 ? items[0] : null);
      if (pick) choose(pick.dataset.name);
    } else if (e.key === "Escape") {
      close();
    }
  });

  // mousedown (not click) so it runs before the box loses focus
  list.addEventListener("mousedown", (e) => {
    e.preventDefault();
    const li = e.target.closest("li");
    if (li && li.dataset.name && !li.classList.contains("disabled")) {
      choose(li.dataset.name);
    }
  });

  search.addEventListener("blur", () => {
    close();

    if (hidden.value) {
      search.value = hidden.value;
      return;
    }

    // typed an exact, available name without clicking it: accept it
    const typed = search.value.trim().toLowerCase();
    const exact = materials().find(
      (m) => m.available > 0 && m.name.toLowerCase() === typed
    );

    if (exact) choose(exact.name);
    else search.value = "";                    // must be picked from the list
  });
}

function addRequisitionRow() {
  const body = document.querySelector("#requisitionForm table tbody");
  if (!body) return;

  const tr = document.createElement("tr");
  tr.innerHTML = `
    <td><input type="number" name="quantity" min="1" readonly placeholder="0"></td>
    <td>
      <div class="req-combo">
        <input type="text" class="req-material-search" placeholder="Search or select material…" autocomplete="off">
        <input type="hidden" name="itemName" class="req-material" value="">
        <ul class="req-options" style="display:none;"></ul>
      </div>
      <div class="req-codes" style="display:none;">
        <div class="req-code-list"></div>
        <div class="req-code-actions">
          <button type="button" class="req-add-line">+ Add code</button>
          <button type="button" class="req-scan-btn">📷 Scan QR</button>
        </div>
        <small class="req-msg"></small>
      </div>
      <input type="hidden" name="itemCodes" value="">
    </td>
    <td><input type="text" name="description"></td>
  `;

  tr._codes = [];      // [{code, status, available}] of the picked material

  body.appendChild(tr);
  resetRowCodes(tr);
  initMaterialCombo(tr);
}

const getRowCodes = (row) =>
  row.querySelector('[name="itemCodes"]').value.split(",").filter(Boolean);

const allRequisitionCodes = () =>
  Array.from(document.querySelectorAll('#requisitionForm [name="itemCodes"]'))
    .flatMap((i) => i.value.split(",").filter(Boolean));

function setRowMessage(row, text, ok) {
  const msg = row.querySelector(".req-msg");
  msg.textContent = text || "";
  msg.className = "req-msg" + (text ? (ok ? " ok" : " err") : "");
}

// One code input per unit. Only codes that passed the server check count.
function addCodeLine(row, focus = true) {
  const list = row.querySelector(".req-code-list");
  const line = document.createElement("div");
  line.className = "req-code-line";
  line.innerHTML = `
    <input type="text" class="req-code-input" placeholder="Pick or type item code" autocomplete="off">
    <button type="button" class="req-remove-line" aria-label="Remove this code">×</button>
  `;
  list.appendChild(line);

  const input = line.querySelector("input");
  if (focus) input.focus();
  return input;
}

// Rebuild hidden field and quantity from the validated inputs
function syncRowCodes(row) {
  const codes = Array.from(row.querySelectorAll(".req-code-input"))
    .map((i) => i.dataset.valid || "")
    .filter(Boolean);

  row.querySelector('[name="itemCodes"]').value = codes.join(",");
  row.querySelector('[name="quantity"]').value = codes.length || "";

  refreshCodeOptions();
  updateSubmitState();
}

// Re-draws the open code dropdown (used codes / loaded codes changed)
function refreshCodeOptions() {
  if (reqCodeInput && reqCodeList.style.display === "block") renderCodeList();
}

// Submit stays disabled until at least one valid item code is on the slip
function updateSubmitState() {
  const btn = document.querySelector('#requisitionForm form button[type="submit"]');
  if (!btn) return;

  const any = allRequisitionCodes().length > 0;
  btn.disabled = !any;
  btn.title = any ? "" : "Add at least one item code first";
}

/* ---- Item-code dropdown: every code of the material is listed; codes that are
   not available (or already on this slip) are visible but greyed out and can't be chosen ---- */

const reqCodeList = document.createElement("ul");
reqCodeList.className = "req-options";
reqCodeList.style.display = "none";

let reqCodeInput = null;
let reqCodeActive = -1;

const enabledCodeItems = () =>
  Array.from(reqCodeList.querySelectorAll("li[data-code]:not(.disabled)"));

function renderCodeList() {
  const input = reqCodeInput;
  if (!input) return;

  const row = input.closest("tr");
  const material = row.querySelector(".req-material").value;
  const own = input.dataset.valid || "";
  const q = own ? "" : input.value.trim().toUpperCase();   // after a pick, show everything again
  const used = new Set(allRequisitionCodes());

  const items = (row._codes || [])
    .filter((c) => c.code.includes(q))
    .sort((x, y) => (y.available - x.available) || x.code.localeCompare(y.code));

  reqCodeList.innerHTML = "";
  reqCodeActive = -1;

  items.forEach((c) => {
    const li = document.createElement("li");
    li.dataset.code = c.code;

    let enabled = c.available;
    let label = c.code;

    if (!c.available) label += " — " + c.status;
    else if (used.has(c.code) && c.code !== own) {
      label += " — already on this slip";
      enabled = false;
    }

    li.textContent = label;
    if (!enabled) {
      li.className = "disabled";
      li.setAttribute("aria-disabled", "true");
    }
    reqCodeList.appendChild(li);
  });

  if (!items.length) {
    const li = document.createElement("li");
    li.className = "disabled";
    li.textContent = !material ? "Pick a material first"
      : q ? "No matching code" : "No item codes found";
    reqCodeList.appendChild(li);
  }
}

function positionCodeList() {
  const input = reqCodeInput;
  if (!input) return;

  const r = input.getBoundingClientRect();
  const below = window.innerHeight - r.bottom - 12;
  const above = r.top - 12;
  const flip = below < 140 && above > below;

  reqCodeList.style.left = r.left + "px";
  reqCodeList.style.width = r.width + "px";
  reqCodeList.style.maxHeight = Math.max(100, Math.min(220, flip ? above : below)) + "px";

  if (flip) {
    reqCodeList.style.top = "auto";
    reqCodeList.style.bottom = (window.innerHeight - r.top + 2) + "px";
  } else {
    reqCodeList.style.bottom = "auto";
    reqCodeList.style.top = (r.bottom + 2) + "px";
  }
}

function openCodeList(input) {
  reqCodeInput = input;

  const host = input.closest(".modal") || document.body;
  if (reqCodeList.parentNode !== host) host.appendChild(reqCodeList);

  renderCodeList();
  reqCodeList.style.display = "block";
  positionCodeList();

  window.addEventListener("scroll", positionCodeList, true);
  window.addEventListener("resize", positionCodeList);
}

function closeCodeList() {
  reqCodeList.style.display = "none";
  reqCodeInput = null;
  reqCodeActive = -1;
  window.removeEventListener("scroll", positionCodeList, true);
  window.removeEventListener("resize", positionCodeList);
}

function highlightCode(index) {
  const items = enabledCodeItems();
  items.forEach((li) => li.classList.remove("active"));
  if (!items.length) return;

  reqCodeActive = (index + items.length) % items.length;
  items[reqCodeActive].classList.add("active");
  items[reqCodeActive].scrollIntoView({ block: "nearest" });
}

// Choosing a code from the list fills the box and checks it
async function pickCode(code) {
  const input = reqCodeInput;
  if (!input) return;

  const row = input.closest("tr");
  input.value = code;
  closeCodeList();

  const result = await validateCodeInput(row, input);
  if (result.message) setRowMessage(row, result.message, result.ok);
}

// mousedown (not click) so it runs before the box loses focus
reqCodeList.addEventListener("mousedown", (e) => {
  e.preventDefault();
  const li = e.target.closest("li");
  if (li && li.dataset.code && !li.classList.contains("disabled")) pickCode(li.dataset.code);
});

async function loadAvailableCodes(row, material) {
  try {
    const response = await fetch("/requisitionCodes?type=" + encodeURIComponent(material));
    const data = await response.json();

    if (row.querySelector(".req-material").value !== material) return;  // changed meanwhile
    row._codes = data.codes || [];
    refreshCodeOptions();
  } catch (error) {
    console.error(error);
  }
}

function resetRowCodes(row) {
  row.querySelector(".req-code-list").innerHTML = "";
  addCodeLine(row, false);
  syncRowCodes(row);
}

function onMaterialChange(row) {
  const material = row.querySelector(".req-material").value;
  const panel = row.querySelector(".req-codes");

  row._codes = [];
  resetRowCodes(row);            // a different material means different units
  setRowMessage(row, "");
  panel.style.display = material ? "block" : "none";

  if (material) {
    loadAvailableCodes(row, material);
    row.querySelector(".req-code-input").focus();
  }
}

// Checks one code input with Flask; marks it valid/invalid
async function validateCodeInput(row, input) {
  const code = input.value.trim().toUpperCase();
  const material = row.querySelector(".req-material").value;

  input.value = code;
  input.classList.remove("ok", "err");

  if (!code) {
    input.dataset.valid = "";
    syncRowCodes(row);
    return { ok: false, message: "" };
  }
  if (input.dataset.valid === code) {
    input.classList.add("ok");
    return { ok: true, message: `${code} added` };
  }

  input.dataset.valid = "";
  syncRowCodes(row);

  if (!material) {
    input.classList.add("err");
    return { ok: false, message: "Pick a material first." };
  }
  if (allRequisitionCodes().includes(code)) {
    input.classList.add("err");
    return { ok: false, message: `${code} is already on this slip.` };
  }

  try {
    const response = await fetch(
      "/requisitionCheckCode?code=" + encodeURIComponent(code) +
        "&type=" + encodeURIComponent(material)
    );
    const data = await response.json();

    // the user kept typing while we were checking: ignore this answer
    if (input.value.trim().toUpperCase() !== code) return { ok: false, message: "" };

    if (!data.ok) {
      input.classList.add("err");
      return { ok: false, message: data.message };
    }

    input.dataset.valid = code;
    input.classList.add("ok");
    syncRowCodes(row);
    return { ok: true, message: `${code} added` };
  } catch (error) {
    console.error(error);
    input.classList.add("err");
    return { ok: false, message: "Could not check the code. Try again." };
  }
}

// Used by the QR scanner: puts the scanned code in the first empty input (or a new one)
async function addCodeToRow(row, raw) {
  const code = (raw || "").trim().toUpperCase();
  const material = row.querySelector(".req-material").value;

  if (!material) return { ok: false, message: "Pick a material first." };
  if (!code) return { ok: false, message: "Enter an item code." };
  if (allRequisitionCodes().includes(code)) {
    return { ok: false, message: `${code} is already on this slip.` };
  }

  let input = Array.from(row.querySelectorAll(".req-code-input"))
    .find((i) => !i.value.trim());
  const created = !input;
  if (!input) input = addCodeLine(row, false);

  input.value = code;
  const result = await validateCodeInput(row, input);

  if (!result.ok) {
    input.value = "";
    input.classList.remove("ok", "err");
    if (created) input.closest(".req-code-line").remove();
  }
  return result;
}

const requisitionBody = document.querySelector("#requisitionForm table tbody");

if (requisitionBody) {
  requisitionBody.addEventListener("click", (e) => {
    const row = e.target.closest("tr");
    if (!row) return;

    if (e.target.classList.contains("req-code-input")) {
      if (!reqCodeInput) openCodeList(e.target);
    } else if (e.target.closest(".req-add-line")) {
      // reuse an empty box instead of piling up blank ones
      const empty = Array.from(row.querySelectorAll(".req-code-input"))
        .find((i) => !i.value.trim());
      if (empty) empty.focus();
      else addCodeLine(row);
    } else if (e.target.closest(".req-scan-btn")) {
      startRequisitionScan(row);
    } else if (e.target.closest(".req-remove-line")) {
      e.target.closest(".req-code-line").remove();
      if (!row.querySelector(".req-code-input")) addCodeLine(row, false);
      syncRowCodes(row);
      setRowMessage(row, "");
    }
  });

  // editing a code makes it unchecked until it is validated again
  requisitionBody.addEventListener("input", (e) => {
    if (!e.target.classList.contains("req-code-input")) return;
    e.target.dataset.valid = "";
    e.target.classList.remove("ok", "err");

    const row = e.target.closest("tr");
    syncRowCodes(row);

    openCodeList(e.target);        // filter the dropdown as you type
  });

  // focusing a code box opens the dropdown
  requisitionBody.addEventListener("focusin", (e) => {
    if (e.target.classList.contains("req-code-input")) openCodeList(e.target);
  });

  // leaving a code box checks it
  requisitionBody.addEventListener("focusout", async (e) => {
    if (!e.target.classList.contains("req-code-input")) return;
    if (reqCodeInput === e.target) closeCodeList();

    const row = e.target.closest("tr");
    if (!row || !e.target.value.trim()) return;

    const result = await validateCodeInput(row, e.target);
    if (result.message) setRowMessage(row, result.message, result.ok);
  });

  // Enter checks the code and moves to the next box instead of submitting the slip
  requisitionBody.addEventListener("keydown", async (e) => {
    if (!e.target.classList.contains("req-code-input")) return;

    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (reqCodeInput !== e.target) openCodeList(e.target);
      highlightCode(reqCodeActive + (e.key === "ArrowDown" ? 1 : -1));
      return;
    }
    if (e.key === "Escape") {
      closeCodeList();
      return;
    }
    if (e.key !== "Enter") return;
    e.preventDefault();

    // Enter on a highlighted code picks it
    if (reqCodeInput === e.target && reqCodeActive >= 0) {
      const li = enabledCodeItems()[reqCodeActive];
      if (li) {
        await pickCode(li.dataset.code);
        return;
      }
    }

    const row = e.target.closest("tr");
    const result = await validateCodeInput(row, e.target);
    if (result.message) setRowMessage(row, result.message, result.ok);

    if (result.ok) {
      const next = Array.from(row.querySelectorAll(".req-code-input"))
        .find((i) => !i.value.trim());
      (next || addCodeLine(row, false)).focus();
    }
  });

  addRequisitionRow();
}

// Every picked material needs at least one item code
const requisitionFormEl = document.querySelector("#requisitionForm form");

if (requisitionFormEl) {
  requisitionFormEl.addEventListener("submit", (e) => {
    let hasItems = false;

    for (const row of requisitionBody.querySelectorAll("tr")) {
      const material = row.querySelector(".req-material").value;

      const unchecked = Array.from(row.querySelectorAll(".req-code-input"))
        .find((i) => i.value.trim() && !i.dataset.valid);

      if (material && unchecked) {
        e.preventDefault();
        alert(`The code "${unchecked.value.trim()}" is not valid. Fix or remove it.`);
        unchecked.focus();
        return;
      }

      if (material && getRowCodes(row).length === 0) {
        e.preventDefault();
        alert(`Enter or scan the item code for ${material}.`);
        row.querySelector(".req-code-input").focus();
        return;
      }
      if (material) hasItems = true;
    }

    if (!hasItems) {
      e.preventDefault();
      alert("Please add at least one material with its item code.");
    }
  });
}

/* ---- QR scanner for item codes (own modal, stays open for several scans) ---- */

let reqScanner = null;
let reqScanRow = null;
let reqScanBusy = false;

async function startRequisitionScan(row) {
  if (reqScanner) return;

  reqScanRow = row;
  document.getElementById("reqScanTitle").textContent =
    "Scan: " + row.querySelector(".req-material").value;
  document.getElementById("reqScanFeedback").textContent = "";
  document.getElementById("reqScanModal").style.display = "block";

  reqScanner = new Html5Qrcode("reqReader");

  const config = { fps: 10, qrbox: 250 };

  try {
    try {
      await reqScanner.start({ facingMode: "environment" }, config, onRequisitionScan, () => {});
    } catch (firstError) {
      // laptops/desktops often have no rear camera: fall back to any camera
      const cameras = await Html5Qrcode.getCameras();
      if (!cameras.length) throw firstError;
      await reqScanner.start(cameras[0].id, config, onRequisitionScan, () => {});
    }
  } catch (error) {
    console.error("Camera error:", error);
    reqScanner = null;
    document.getElementById("reqScanModal").style.display = "none";
    alert(cameraErrorMessage(error));
  }
}

// Tell the user WHY the camera didn't start
function cameraErrorMessage(error) {
  if (!window.isSecureContext) {
    return (
      "The browser blocks the camera on this address (" + location.origin + ").\n\n" +
      "Cameras only work on https:// or http://localhost. " +
      "Open the site as http://localhost:5000, or use https. " +
      "For now you can type the item code."
    );
  }

  const name = (error && error.name) || "";
  const text = String((error && error.message) || error || "");

  if (name === "NotAllowedError" || /permission|denied/i.test(text)) {
    return "Camera permission is blocked. Click the camera/lock icon in the address bar, allow the camera, then try again.";
  }
  if (name === "NotFoundError" || /no camera|not found|requested device/i.test(text)) {
    return "No camera was found on this device. You can type the item code instead.";
  }
  if (name === "NotReadableError" || /in use|could not start video|not readable/i.test(text)) {
    return "The camera is being used by another app or tab. Close it and try again.";
  }
  return "Could not start the camera (" + (name || text || "unknown error") + "). You can type the item code instead.";
}

async function onRequisitionScan(decodedText) {
  if (reqScanBusy || !reqScanRow) return;
  reqScanBusy = true;

  const result = await addCodeToRow(reqScanRow, decodedText);
  const feedback = document.getElementById("reqScanFeedback");

  if (feedback) {
    feedback.textContent = (result.ok ? "✔ " : "✖ ") + result.message;
  }
  setRowMessage(reqScanRow, result.message, result.ok);

  if (result.ok && navigator.vibrate) navigator.vibrate(100);

  // short pause so the same QR isn't read again immediately
  setTimeout(() => { reqScanBusy = false; }, 1200);
}

async function stopRequisitionScan() {
  if (reqScanner) {
    try {
      if (reqScanner.isScanning) await reqScanner.stop();
      reqScanner.clear();
    } catch (error) {
      console.error("Error stopping scanner:", error);
    }
    reqScanner = null;
  }

  reqScanRow = null;
  reqScanBusy = false;
  document.getElementById("reqScanModal").style.display = "none";
}

function printRequisition() {
  const form = document.querySelector("#requisitionForm form");

  const esc = (t) =>
    String(t)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const val = (name) => {
    const el = form.elements[name];
    return el && el.value ? esc(el.value.trim()) : "";
  };

  const members = Array.from(form.querySelectorAll('input[name="member[]"]'))
    .map((i) => i.value.trim())
    .filter(Boolean);

  const rows = Array.from(form.querySelectorAll("tbody tr")).map((tr) => {
    const item = tr.querySelector('[name="itemName"]').value.trim();
    const codes = tr.querySelector('[name="itemCodes"]');
    const codeText = codes && codes.value ? codes.value.split(",").join(", ") : "";

    return {
      qty: tr.querySelector('[name="quantity"]').value.trim(),
      item: codeText ? item + " (" + codeText + ")" : item,
      desc: tr.querySelector('[name="description"]').value.trim(),
    };
  });

  // pad with blank lines so a handwritten slip still has room
  while (rows.length < 10) rows.push({ qty: "", item: "", desc: "" });
  while (members.length < 4) members.push("");

  const logo = document.querySelector("#requisitionForm .form-logo");
  const logoHtml = logo
    ? '<img src="' + esc(logo.src) + '" class="logo" alt="Logo">'
    : "";

  const memberHtml = members
    .map(
      (m, i) =>
        "<div class='member'>" + (i + 1) + ". " + esc(m) + "</div>",
    )
    .join("");

  const rowHtml = rows
    .map(
      (r) =>
        "<tr><td class='c'>" + esc(r.qty) + "</td><td>" + esc(r.item) +
        "</td><td>" + esc(r.desc) + "</td></tr>",
    )
    .join("");

  const html =
    "<!DOCTYPE html><html><head><meta charset='utf-8'>" +
    "<title>Requisition Form</title><style>" +
    "@page { size: A4; margin: 15mm; }" +
    "body { font-family: Arial, Helvetica, sans-serif; font-size: 12px; color: #000; }" +
    ".header { text-align: center; line-height: 1.35; margin-bottom: 14px; }" +
    ".header .logo { height: 70px; }" +
    ".header h2 { margin: 2px 0; font-size: 15px; }" +
    ".header h3 { margin: 2px 0; font-size: 14px; }" +
    ".header h4 { margin: 8px 0 0; font-size: 14px; text-decoration: underline; }" +
    ".info { width: 100%; border-collapse: collapse; margin-bottom: 10px; }" +
    ".info td { padding: 4px 6px; width: 50%; vertical-align: top; }" +
    ".info b { margin-right: 4px; }" +
    ".val { display: inline-block; min-width: 120px; border-bottom: 1px solid #000; padding: 0 4px; }" +
    ".members { margin-bottom: 12px; }" +
    ".member { border-bottom: 1px solid #000; min-height: 18px; margin: 4px 0; padding: 0 4px; }" +
    "table.items { width: 100%; border-collapse: collapse; margin-bottom: 28px; }" +
    "table.items th, table.items td { border: 1px solid #000; padding: 6px; height: 20px; }" +
    "table.items th { background: #eee; }" +
    ".c { text-align: center; width: 70px; }" +
    ".sign { display: flex; justify-content: space-between; gap: 24px; margin-top: 30px; }" +
    ".sign div { flex: 1; text-align: center; }" +
    ".sign .name { border-bottom: 1px solid #000; min-height: 20px; padding-bottom: 2px; }" +
    ".sign .role { margin-top: 4px; }" +
    "</style></head><body>" +
    "<div class='header'>" + logoHtml +
    "<h2>CITY COLLEGE OF ANGELES</h2>" +
    "<h2>Institute of Education, Arts and Sciences</h2>" +
    "<h3>SCIENCE LABORATORY</h3>" +
    "<h4>REQUISITION FORM</h4></div>" +
    "<table class='info'>" +
    "<tr><td><b>Course/Section:</b><span class='val'>" + val("CourseSection") + "</span></td>" +
    "<td><b>Experiment No.:</b><span class='val'>" + val("ExperimentNo") + "</span></td></tr>" +
    "<tr><td><b>Group No.:</b><span class='val'>" + val("GroupNo") + "</span></td>" +
    "<td><b>Title:</b><span class='val'>" + val("Title") + "</span></td></tr>" +
    "<tr><td><b>Group Leader &amp; Student No.:</b><span class='val'>" + val("GroupLeader") + "</span></td>" +
    "<td><b>Date Borrowed:</b><span class='val'>" + val("DateBorrowed") + "</span></td></tr>" +
    "</table>" +
    "<div class='members'><b>Member Name &amp; Student No.:</b>" + memberHtml + "</div>" +
    "<table class='items'><thead><tr><th>Quantity</th>" +
    "<th>Instruments / Apparatus / Materials</th><th>Description</th></tr></thead>" +
    "<tbody>" + rowHtml + "</tbody></table>" +
    "<div class='sign'>" +
    "<div><div class='name'>" + val("NotedBy") + "</div><div class='role'>Noted by</div></div>" +
    "<div><div class='name'>" + val("ReceivedBy") + "</div><div class='role'>Received by</div></div>" +
    "<div><div class='name'>" + val("IssuedBy") + "</div><div class='role'>Issued by</div></div>" +
    "</div>" +
    "<script>window.onload = function () { window.focus(); window.print(); };</" + "script>" +
    "</body></html>";

  const w = window.open("", "_blank");
  if (!w) {
    alert("Please allow pop-ups for this site to print the slip.");
    return;
  }
  w.document.open();
  w.document.write(html);
  w.document.close();
}


function viewBreakage(id) {

    const report = breakageReports.find(
        r => String(r.breakageID) === String(id)
    );

    if (!report) {
        alert("Breakage report not found.");
        return;
    }

    const members = report.members || [];
    const items = report.items || [];

    document.getElementById("breakageDetails").innerHTML = `
        <h3>Group Information</h3>

        <p><strong>Group Number:</strong> ${report.groupNo || '-'}</p>
        <p><strong>Group Leader:</strong> ${report.groupLeader || '-'}</p>
        <p><strong>Subject:</strong> ${report.subject}</p>
        <p><strong>Instructor:</strong> ${report.instructor}</p>
        <p><strong>Course & Section:</strong> ${report.courseSection || '-'}</p>
        <p><strong>Schedule:</strong> ${report.schedule || '-'}</p>
        <p><strong>Date:</strong> ${report.date}</p>
        <p><strong>Prepared By:</strong> ${report.preparedBy || '-'}</p>

        <h3>Group Members</h3>
        <ul>
            ${members.map(m => `<li>${escapeHTML(m.memberDetails)}</li>`).join('')}
        </ul>

        <h3>Broken Items</h3>

        <table class="records-table">
            <thead>
                <tr>
                    <th>Item</th>
                    <th>Description</th>
                    <th>Item Code</th>
                    <th>Remarks</th>
                    <th>Unit Cost</th>
                </tr>
            </thead>

            <tbody>
                ${items.map(item => `
                    <tr>
                        <td>${escapeHTML(item.item)}</td>
                        <td>${escapeHTML(item.description || '-')}</td>
                        <td>${escapeHTML(item.itemCode)}</td>
                        <td>${escapeHTML(item.remarks || '-')}</td>
                        <td>₱${Number(item.unitCost).toFixed(2)}</td>
                    </tr>
                `).join('')}
            </tbody>
        </table>

        <h3>Total Amount: ₱${Number(report.totalAmount).toFixed(2)}</h3>
    `;

    document.getElementById("breakageModal").style.display = "flex";
}

function closeBreakage() {
    document.getElementById("breakageModal").style.display = "none";
}

function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[char]);
}


function addBreakageItem() {
    const tbody = document.getElementById("breakageItems");
    const row = document.createElement("tr");

    row.innerHTML = `
        <td>
            <input type="text" name="item[]" placeholder="Item" required>
        </td>
        <td>
            <input type="text" name="itemCode[]" placeholder="Item code" required>
        </td>
        <td>
            <input type="text" name="description[]" placeholder="Item description">
        </td>
        <td>
            <input type="text" name="remarks[]" placeholder="Remarks">
        </td>
        <td>
            <input type="number" name="unitCost[]" min="0" step="0.01" value="0" required>
        </td>
    `;

    tbody.appendChild(row);
}


// Automatically calculate quantity × unit cost
const breakageItemsEl = document.getElementById("breakageItems");

if (breakageItemsEl) {
    breakageItemsEl.addEventListener("input", function(event) {
        if (
            event.target.name !== "quantity[]" &&
            event.target.name !== "unitCost[]"
        ) {
            return;
        }

        const row = event.target.closest("tr");

        const quantity =
            Number(row.querySelector('[name="quantity[]"]').value) || 0;

        const unitCost =
            Number(row.querySelector('[name="unitCost[]"]').value) || 0;

        row.querySelector('[name="totalAmount[]"]').value =
            (quantity * unitCost).toFixed(2);
    });
}


/* =========================================================
   HIDDEN ROWS ("See All" / "See Less")
   ========================================================= */

document.addEventListener("DOMContentLoaded", function () {
  hideExtraRows("returnTableMain", "seeAllRtrnBtn", 10);
  hideExtraRows("tableReservation", "seeAllBtn", 5);
  hideExtraRows("tableBreakage", "seeAllBreakageBtn", 5);
  hideExtraRows("tableRequisition", "seeAllRequisitionBtn", 5);
});

function hideExtraRows(tableId, buttonId, limit = 5) {
  const table = document.getElementById(tableId);
  const button = document.getElementById(buttonId);
  if (!table || !button) return;

  const rows = table.querySelectorAll("tbody tr.data-row");
  rows.forEach((row, index) => {
    row.style.display = index >= limit ? "none" : "";
  });

  button.style.display = rows.length > limit ? "inline-block" : "none";
  button.textContent = "See All";
  console.log("rows found:", rows.length);
}

function seeAllRows(container) {
  // a table -> its .data-row rows; any other box -> its .notif-card children
  return container.tagName === "TABLE"
    ? container.querySelectorAll("tbody tr.data-row")
    : container.querySelectorAll(":scope > .notif-card");
}

function seeAll(tableId, buttonId, limit = 5) {
  const table = document.getElementById(tableId);
  const button = document.getElementById(buttonId);
  if (!table || !button) return;

  const rows = seeAllRows(table);
  const showingAll = button.textContent.trim() === "See All";

  rows.forEach((row, index) => {
    row.style.display = (showingAll || index < limit) ? "" : "none";
  });

  button.textContent = showingAll ? "See Less" : "See All";
}

/* Hide everything past `limit` and reveal the See All button (only if needed). */
function initSeeAll(tableId, buttonId, limit = 5) {
  const table = document.getElementById(tableId);
  const button = document.getElementById(buttonId);
  if (!table || !button) return;

  const rows = seeAllRows(table);
  rows.forEach((row, index) => { row.style.display = index < limit ? "" : "none"; });
  button.textContent = "See All";
  button.style.display = rows.length > limit ? "" : "none";
}

/* =========================================================
   RESERVATION
   ========================================================= */

const reservationForm = document.querySelector("#reservationForm form");

/* Live conflict check: runs whenever the date, times or any item changes. */
const reservationConflictBox = document.getElementById("reservationConflict");
let reservationCheckTimer = null;
let reservationCheckSeq = 0;
let reservationHasConflict = false;

function showReservationConflict(result) {
  if (!reservationConflictBox) return;

  reservationHasConflict = !result.ok;   // only a hint: the server decides on submit

  if (result.empty) {
    reservationConflictBox.style.display = "none";
    return;
  }

  reservationConflictBox.className = "res-conflict " + (result.ok ? "good" : "bad");
  reservationConflictBox.style.display = "block";

  if (result.ok) {
    reservationConflictBox.textContent = "✔ No conflicts for this date and time.";
    return;
  }

  reservationConflictBox.innerHTML = "";
  const title = document.createElement("strong");
  title.textContent = "Conflict found – press Submit to see the expected return dates:";
  reservationConflictBox.appendChild(title);

  const list = document.createElement("ul");
  result.problems.forEach((p) => {
    const li = document.createElement("li");
    li.textContent = p.message;
    list.appendChild(li);
  });
  reservationConflictBox.appendChild(list);
}

async function checkReservationConflict() {
  const form = reservationForm;
  const data = new FormData(form);

  const items = data.getAll("item[]").map((i) => i.trim()).filter(Boolean);
  const dateOfUse = data.get("dateOfUse");
  const time = data.get("time");

  if (!items.length || !dateOfUse || !time) {
    showReservationConflict({ ok: true, empty: true, problems: [] });
    return;
  }

  const params = new URLSearchParams();
  const qtys = data.getAll("qty[]");
  data.getAll("item[]").forEach((name, idx) => {
    if (!name.trim()) return;
    params.append("item", name.trim());
    params.append("qty", qtys[idx] || "1");
  });
  params.set("dateOfUse", dateOfUse);
  params.set("time", time);
  if (data.get("endTime")) params.set("endTime", data.get("endTime"));

  const seq = ++reservationCheckSeq;

  try {
    const response = await fetch("/checkReservationConflict?" + params.toString());
    const result = await response.json();
    if (seq !== reservationCheckSeq) return;      // a newer check is already running
    showReservationConflict(result);
  } catch (error) {
    console.error(error);                         // the server re-checks on submit anyway
  }
}

if (reservationForm) {
  ["input", "change"].forEach((type) => {
    reservationForm.addEventListener(type, (e) => {
      const name = e.target.name;
      if (!["dateOfUse", "time", "endTime", "item[]"].includes(name)) return;

      clearTimeout(reservationCheckTimer);
      reservationCheckTimer = setTimeout(checkReservationConflict, 350);
    });
  });

  reservationForm.addEventListener("submit", async function (event) {
    event.preventDefault();

    const form = this;

    try {
      const response = await fetch(form.action, {
        method: "POST",
        body: new FormData(form),
      });

      if (response.ok) {
        showReservationSummary(form);
        return;
      }

      const text = await response.text();
      let result = null;
      try { result = JSON.parse(text); } catch { /* plain-text error */ }

      if (result && result.conflict) {
        showNotice(buildConflictNode(result.problems), "Item not available");
      } else {
        showNotice((result && result.error) || text || "Failed to save reservation.");
      }
    } catch (error) {
      console.error(error);
      showNotice("Something went wrong. Please try again.");
    }
  });
}

/* Pop-up body: each unavailable item, who holds it, and when it is expected back. */
function buildConflictNode(problems) {
  const wrap = document.createElement("div");
  wrap.style.textAlign = "left";

  const intro = document.createElement("p");
  intro.textContent = "These items are not available for the requested date. Tell the student the date it will be free:";
  wrap.appendChild(intro);

  (problems || []).forEach((p) => {
    const box = document.createElement("div");
    box.style.cssText = "margin:8px 0;padding:8px 10px;border:1px solid rgba(128,128,128,.4);border-radius:8px;";

    const head = document.createElement("strong");
    head.textContent = p.item ? `${p.item} (need ${p.requested}, free ${p.free})` : "Problem";
    box.appendChild(head);

    if (!p.item) {
      const m = document.createElement("div");
      m.textContent = p.message;
      box.appendChild(m);
    }

    const list = document.createElement("ul");
    list.style.cssText = "margin:6px 0 0 18px;padding:0;";
    (p.blockers || []).forEach((b) => {
      const li = document.createElement("li");
      const who = b.who ? ` – ${b.who}` : "";
      const due = b.overdue
        ? ` – OVERDUE ${b.daysOverdue} day(s), was due ${b.dueText || ""}`
        : b.expectedReturn ? ` – expected return ${b.expectedReturn}` : " – no return date yet";
      li.textContent = `${b.code || ""} ${b.kind || ""}${who}${due}`.trim();
      list.appendChild(li);
    });
    if (p.blockerCount > (p.blockers || []).length) {
      const li = document.createElement("li");
      li.textContent = `+${p.blockerCount - p.blockers.length} more`;
      list.appendChild(li);
    }
    box.appendChild(list);

    const next = document.createElement("div");
    next.style.marginTop = "6px";
    next.innerHTML = "";
    const label = document.createElement("strong");
    label.textContent = "Earliest available: ";
    next.appendChild(label);
    next.appendChild(document.createTextNode(p.nextAvailable || "no confirmed return date yet"));
    box.appendChild(next);

    wrap.appendChild(box);
  });
  return wrap;
}

/* "+ Add" in the reservation form: item + quantity + remarks */
function addReservationItem() {
  const holder = document.getElementById("numOfItems");
  if (!holder) return;

  const row = document.createElement("div");
  row.className = "res-item";

  const name = document.createElement("input");
  name.type = "text"; name.name = "item[]"; name.setAttribute("list", "itemNames");
  name.placeholder = "Enter item name"; name.autocomplete = "off"; name.required = true;

  const qty = document.createElement("input");
  qty.type = "number"; qty.name = "qty[]"; qty.min = "1"; qty.max = "500";
  qty.value = "1"; qty.title = "Quantity"; qty.required = true;

  const rem = document.createElement("input");
  rem.type = "text"; rem.name = "itemRemarks[]"; rem.placeholder = "Remarks (optional)";

  row.append(name, qty, rem);
  holder.appendChild(row);
}

function showReservationSummary(form) {
  const data = new FormData(form);

  const fields = {
    sumSchoolID: data.get("SchoolID"),
    sumDateFiled: data.get("dateFiled"),
    sumActivity: data.get("activity"),
    sumObjective: data.get("objective"),
    sumDateOfUse: data.get("dateOfUse"),
    sumTime: data.get("endTime") ? `${data.get("time")} – ${data.get("endTime")}` : data.get("time"),
    sumYearSection: data.get("yearAndSection"),
    sumStudents: data.get("numberOfStudent"),
    sumTeacher: data.get("teacher"),
    sumApprovedBy: data.get("ApprovedBy"),
  };

  for (const [id, value] of Object.entries(fields)) {
    document.getElementById(id).textContent = value || "-";
  }

  const names = data.getAll("item[]");
  const qtys = data.getAll("qty[]");
  const notes = data.getAll("itemRemarks[]");
  const lines = [];
  names.forEach((n, i) => {
    if (!n.trim()) return;
    const q = parseInt(qtys[i], 10) || 1;
    const r = (notes[i] || "").trim();
    lines.push(`${n.trim()} × ${q}${r ? " (" + r + ")" : ""}`);
  });
  document.getElementById("sumItems").textContent = lines.join(", ") || "-";
  const er = document.getElementById("sumExpectedReturn");
  if (er) er.textContent = data.get("expectedReturn") || "-";

  closeForm("reservationForm");
  document.getElementById("reservationSummary").style.display = "block";
}

function printSummary() {
  const printable = document.getElementById("printableReservation");

  if (!printable) {
    alert("Reservation summary not found.");
    return;
  }

  // Open a separate window without the website's layout
  const printWindow = window.open("", "_blank", "width=900,height=700");

  if (!printWindow) {
    alert("Please allow pop-ups to print the reservation.");
    return;
  }

  printWindow.document.open();

  printWindow.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>Reservation Form</title>

            <style>
                @page {
                    size: A4 portrait;
                    margin: 15mm;
                }

                * {
                    box-sizing: border-box;
                }

                body {
                    font-family: Arial, sans-serif;
                    font-size: 12px;
                    color: black;
                    margin: 0;
                    width: 100%;
                }

                .form-header {
                    text-align: center;
                    margin-bottom: 24px;
                }

                .form-header img {
                    width: 75px;
                    height: auto;
                    object-fit: contain;
                }

                h2, h3, h4 {
                    margin: 5px 0;
                }

                p {
                    margin: 12px 0;
                    overflow-wrap: anywhere;
                }

                table {
                    width: 100%;
                    border-collapse: collapse;
                    table-layout: fixed;
                    margin: 16px 0;
                }

                th, td {
                    border: 1px solid black;
                    padding: 8px;
                    text-align: left;
                    overflow-wrap: anywhere;
                    vertical-align: top;
                }

                th {
                    font-weight: bold;
                }

                #sumItems {
                    white-space: pre-wrap;
                }
            </style>
        </head>

        <body>
            ${printable.innerHTML}
        </body>
        </html>
    `);

  printWindow.document.close();

  // Wait for the logo and other resources before printing
  printWindow.onload = function () {
    printWindow.focus();
    printWindow.print();
  };
}

// end of reservation


/* =========================================================
   BREAKAGE: submit -> printable summary
   (Prepared by + Group Leader signature are required in the
   form and again in Flask's saveBreakage.)
   ========================================================= */

const breakageForm = document.querySelector("#breakageForm form");

if (breakageForm) {
  breakageForm.addEventListener("submit", async function (event) {
    event.preventDefault();

    const form = this;
    const submitBtn = form.querySelector('button[type="submit"]');
    let saved = false;

    if (submitBtn) submitBtn.disabled = true;   // stop double submits

    try {
      const response = await fetch(form.action, {
        method: "POST",
        body: new FormData(form),
      });

      if (response.ok) {
        saved = true;
        showBreakageSummary(form);
      } else {
        const message = await response.text();
        alert(message || "Failed to save breakage report.");
      }
    } catch (error) {
      console.error(error);
      alert("Something went wrong. Please try again.");
    } finally {
      if (submitBtn && !saved) submitBtn.disabled = false;
    }
  });
}

function showBreakageSummary(form) {
  const data = new FormData(form);

  const setText = (id, value) => {
    document.getElementById(id).textContent = (value || "").toString().trim() || "-";
  };

  setText("sumBkSubject", data.get("subject"));
  setText("sumBkGroupNo", data.get("groupNo"));
  setText("sumBkSchedule", data.get("schedule"));
  setText("sumBkInstructor", data.get("instructor"));
  setText("sumBkCourse", data.get("courseSection"));
  setText("sumBkDate", data.get("date"));
  setText("sumBkPayDate", data.get("expectedPayDate"));
  setText("sumBkPrepared", data.get("preparedBy"));
  setText("sumBkLeader", data.get("groupLeader"));
  setText("sumBkInstructorSign", data.get("instructor"));

  // members
  const memberList = document.getElementById("sumBkMembers");
  memberList.innerHTML = "";
  data.getAll("member[]")
    .map((m) => m.trim())
    .filter(Boolean)
    .forEach((m) => {
      const li = document.createElement("li");
      li.textContent = m;
      memberList.appendChild(li);
    });

  // damaged items (skips empty rows, same as the server)
  const names = data.getAll("item[]");
  const codes = data.getAll("itemCode[]");
  const descriptions = data.getAll("description[]");
  const remarks = data.getAll("remarks[]");
  const costs = data.getAll("unitCost[]");

  const body = document.getElementById("sumBkItems");
  body.innerHTML = "";
  let total = 0;

  names.forEach((name, i) => {
    const item = name.trim();
    const code = (codes[i] || "").trim().toUpperCase();
    const description = (descriptions[i] || "").trim();
    const remark = (remarks[i] || "").trim();

    if (!item && !code && !description) return;

    const cost = parseFloat(costs[i]) || 0;
    total += cost;

    const tr = document.createElement("tr");
    [item, code, description, remark, cost.toFixed(2)].forEach((value, col) => {
      const td = document.createElement("td");
      td.textContent = value || "-";
      if (col === 4) td.style.textAlign = "right";
      tr.appendChild(td);
    });
    body.appendChild(tr);
  });

  document.getElementById("sumBkTotal").textContent = total.toFixed(2);

  closeForm("breakageForm");
  document.getElementById("breakageSummary").style.display = "block";
}

// Reusable: print any element in a clean window (A4, no site layout)
function printSection(elementId, title, extraCss = "") {
  const printable = document.getElementById(elementId);

  if (!printable) {
    alert("Nothing to print.");
    return;
  }

  const printWindow = window.open("", "_blank", "width=900,height=700");

  if (!printWindow) {
    alert("Please allow pop-ups to print.");
    return;
  }

  printWindow.document.open();
  printWindow.document.write(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>${title}</title>
      <style>
        @page { size: A4 portrait; margin: 15mm; }
        * { box-sizing: border-box; }
        body { font-family: Arial, sans-serif; font-size: 12px; color: black; margin: 0; width: 100%; }
        .form-header { text-align: center; margin-bottom: 24px; }
        .form-header img { width: 75px; height: auto; object-fit: contain; }
        h2, h3, h4 { margin: 5px 0; }
        p { margin: 12px 0; overflow-wrap: anywhere; }
        table { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 16px 0; }
        th, td { border: 1px solid black; padding: 8px; text-align: left; overflow-wrap: anywhere; vertical-align: top; }
        th { font-weight: bold; }
        ${extraCss}
      </style>
    </head>
    <body>${printable.innerHTML}</body>
    </html>
  `);
  printWindow.document.close();

  // wait for the logo before printing
  printWindow.onload = function () {
    printWindow.focus();
    printWindow.print();
  };
}

function printBreakage() {
  printSection("printableBreakage", "Breakage Form", `
    .bk-meta { margin: 12px 0; }
    .bk-meta td { border: none; padding: 3px 6px; }
    tfoot td { font-weight: bold; }
    .bk-sign { display: flex; justify-content: space-between; gap: 20px; margin-top: 60px; }
    .bk-sign > div { flex: 1; text-align: center; }
    .bk-sign .bk-name { min-height: 18px; font-weight: bold; }
    .bk-sign .bk-line { border-top: 1px solid #000; padding-top: 4px; }
    tr { page-break-inside: avoid; }
  `);
}



// forms

/* =========================================================
   SEARCH FORMS PAGE (all 3 tables)
   ========================================================= */
function searchForms() {
  const input = document.getElementById("formsSearch");
  if (!input) return;

  const search = input.value.toLowerCase().trim();
  const seeAllBtn = document.getElementById("seeAllBtn");

  document.querySelectorAll(".records-table tbody tr").forEach((row) => {
    // Ignore cells with buttons so searching "more" doesn't match every row
    const text = Array.from(row.cells)
      .filter((cell) => !cell.querySelector("button"))
      .map((cell) => cell.textContent)
      .join(" ")
      .toLowerCase();

    row.style.display = text.includes(search) ? "" : "none";
  });

  if (search === "") {
    // Back to normal: first 5 reservation rows + See All button
    hideExtraRows("tableReservation", "seeAllBtn", 5);
  } else if (seeAllBtn) {
    // While searching, show every match, so the See All button isn't needed
    seeAllBtn.style.display = "none";
  }
}

function openMoreForm(button) {
    const g = JSON.parse(button.dataset.group);
    const content = document.getElementById("moreContent");
    const title = document.getElementById("moreTitle");
    if (title) title.textContent = "Reservation Details";
    content.innerHTML = "";

    const first = (g.reservations && g.reservations[0]) || {};
    const status = g.state === "returned" ? "Returned " + (g.returnedAt || "")
                 : g.state === "overdue" ? "Overdue (" + g.daysOverdue + " day/s)"
                 : "Not yet returned";

    [
        ["Activity", g.activity],
        ["Objective", first.objective],
        ["Date Filed", g.dateFiled],
        ["Date of Activity", g.dateOfUse],
        ["Time", g.endTime ? g.time + " – " + g.endTime : g.time],
        ["Expected Return", g.expectedReturn || "-"],
        ["Status", status],
        ["Year & Section", first.yearAndSection],
        ["Number of Students", first.numberOfStudent],
        ["Teacher In Charge", g.teacher],
        ["Approved By", first.ApprovedBy],
        ["Reservation Group ID", g.ID],
    ].forEach(([label, value]) => appendDetail(content, label, value));

    appendHeading(content, "Materials / Equipment Needed");
    (g.materials || []).forEach((m) => {
        appendLine(content, `${m.name} × ${m.qty}` + (m.remarks ? ` — ${m.remarks}` : ""));
    });

    openForm("moreForm");
}

// ---------- shared helpers for the More popup ----------
function appendDetail(content, label, value) {
    const p = document.createElement("p");
    const strong = document.createElement("strong");

    strong.textContent = label + ": ";
    p.appendChild(strong);
    p.appendChild(document.createTextNode(value ?? ""));
    content.appendChild(p);
}

function appendHeading(content, text) {
    const heading = document.createElement("h3");
    heading.textContent = text;
    content.appendChild(heading);
}

function appendLine(content, text) {
    const p = document.createElement("p");
    p.textContent = text;
    content.appendChild(p);
}

// ---------- Breakage ----------
function openBreakageMore(button) {
    const r = JSON.parse(button.dataset.record);
    const content = document.getElementById("moreContent");

    document.getElementById("moreTitle").textContent = "Breakage Details";
    content.innerHTML = "";

    appendDetail(content, "Group No.", r.groupNo);
    appendDetail(content, "Schedule", r.schedule);
    appendDetail(content, "Prepared By", r.preparedBy);
    appendDetail(content, "Quantity", r.items.length);
    appendDetail(content, "Total Amount", "₱" + Number(r.totalAmount).toFixed(2));
    appendDetail(content, "Expected Date to Pay", r.expectedPayDate || "-");
    appendDetail(content, "Payment",
        r.payState === "paid" ? "Paid " + (r.paidAt || "")
        : r.payState === "overdue" ? "OVERDUE (" + r.daysOverdue + " day/s)" : "Unpaid");

    appendHeading(content, "Group Members");
    r.members.forEach(m => appendLine(content, m.memberDetails));

    appendHeading(content, "Broken Items");
    r.items.forEach(i => {
        appendLine(
            content,
            i.item + " (" + i.itemCode + ")" +
            " | Description: " + (i.description || "-") +
            " | Remarks: " + (i.remarks || "-") +
            " | Unit Cost: ₱" + Number(i.unitCost).toFixed(2)
        );
    });

    openForm("moreForm");
}

// ---------- Requisition ----------
function openRequisitionMore(button) {
    const r = JSON.parse(button.dataset.record);
    const content = document.getElementById("moreContent");

    document.getElementById("moreTitle").textContent = "Requisition Details";
    content.innerHTML = "";

    appendDetail(content, "Group No.", r.GroupNo);
    appendDetail(content, "Noted By", r.NotedBy || "-");
    appendDetail(content, "Received By", r.ReceivedBy || "-");
    appendDetail(content, "Issued By", r.IssuedBy || "-");

    appendHeading(content, "Group Members");
    r.members.forEach(m => appendLine(content, m.MemberInfo));

    appendHeading(content, "Requested Items");
    r.items.forEach(i => {
        appendLine(
            content,
            i.Quantity + " x " + i.ItemName +
            ((i.codes && i.codes.length) ? " [" + i.codes.join(", ") + "]" : "") +
            " | Description: " + (i.Description || "-")
        );
    });

    openForm("moreForm");
}


// ---------- Forms page actions ----------
async function formsPost(url, body) {
    try {
        const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body || {}),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.success === false) {
            showNotice(data.error || data.message || "Action failed.");
            return null;
        }
        return data;
    } catch (err) {
        showNotice("Server error.");
        return null;
    }
}

let currentReservationGroup = null;

function openReservationModify(button) {
    const g = JSON.parse(button.dataset.group);
    currentReservationGroup = g.ID;

    const box = document.getElementById("resModifySummary");
    box.innerHTML = "";
    appendDetail(box, "Teacher", g.teacher);
    appendDetail(box, "Date of Activity", g.dateOfUse);
    appendDetail(box, "Materials", (g.materials || []).map((m) => `${m.name} × ${m.qty}`).join(", "));

    document.getElementById("resExpectedReturn").value = g.expectedReturn || g.dateOfUse || "";
    openForm("resModifyForm");
}

async function saveReservationModify() {
    const value = document.getElementById("resExpectedReturn").value;
    if (!value) { showNotice("Please pick the expected return date."); return; }
    const data = await formsPost(`/api/reservations/${currentReservationGroup}/modify`, { expectedReturn: value });
    if (data) showSuccess("Expected return updated to " + data.expectedReturn + ".", () => location.reload());
}

async function confirmReservationReturn() {
    const data = await formsPost(`/api/reservations/${currentReservationGroup}/return`);
    if (data) showSuccess(data.message || "Reservation marked as returned.", () => location.reload());
}

async function confirmRequisitionReturn(id) {
    const data = await formsPost(`/api/requisitions/${id}/return`);
    if (data) showSuccess(data.message || "Requisition marked as returned.", () => location.reload());
}

async function markBreakagePaid(id) {
    const data = await formsPost(`/api/breakage/${id}/pay`);
    if (data) showSuccess("Marked as paid.", () => location.reload());
}

async function checkBreakageItemCode(input) {
    const itemCode = input.value.trim();
    const warning = input.parentElement.querySelector(".item-code-warning");

    if (!itemCode) {
        if (warning) warning.remove();
        input.setCustomValidity("");
        return;
    }

    try {
        const response = await fetch("/checkItemCode", {
            method: "POST",
            headers: {
                "Content-Type": "application/x-www-form-urlencoded"
            },
            body: new URLSearchParams({
                itemCode: itemCode
            })
        });

        const result = await response.json();

        if (!result.valid) {
            input.setCustomValidity(result.message);
            input.reportValidity();
        } else {
            input.setCustomValidity("");
        }
    } catch (error) {
        console.error("Could not validate item code:", error);
    }
}

function toggleProfileMenu() {
    const dropdown = document.getElementById("profileDropdown");
    dropdown.classList.toggle("show");
}
// Close the menu when clicking outside
document.addEventListener("click", function (event) {
    const menu = document.querySelector(".profile-menu");
    const dropdown = document.getElementById("profileDropdown");
    if (menu && dropdown && !menu.contains(event.target)) {
        dropdown.classList.remove("show");
    }
});


//notification



function handleUser(userId, action) {
    if (action === 'decline' && !confirm("Decline and delete this registration?")) {
        return;
    }

    const url = action === 'verify' ? '/verifyUser' : '/declineUser';

    fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId })
    })
    .then(res => res.json())
    .then(data => {
        if (data.success) {
            document.getElementById("user-" + userId).remove();

            if (!document.querySelector(".notif-card:not(.flag-card)")) {
                document.getElementById("notifList").innerHTML =
                    '<p class="notif-empty">No pending users.</p>';
            }
        } else {
            alert(data.message || "Action failed.");
        }
    })
    .catch(() => alert("Server error."));
}
function dismissFlag(btn) {
    const card = btn.closest(".flag-card");
    const name = card.dataset.name;

    fetch("/dismissFlag", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name })
    })
    .then(res => res.json())
    .then(data => {
        if (data.success) {
            card.remove();
            if (!document.querySelector(".flag-card")) {
                document.getElementById("flagList").innerHTML =
                    '<p class="notif-empty">No flagged attempts.</p>';
            }
        }
    })
    .catch(() => alert("Server error."));
}

//popover
// message can be text or a DOM node (used for the conflict list).
// Returns the popover so callers can style it; onClose runs once it closes.
function ensureNoticeStyle() {
    if (document.getElementById("noticeFallbackStyle")) return;
    const st = document.createElement("style");
    st.id = "noticeFallbackStyle";
    // :where() = zero specificity, so your own popover CSS always wins
    st.textContent = `
      :where(#noticePopover){width:min(92vw,380px);padding:28px 26px 22px;border:none;border-radius:18px;
        text-align:center;color:#2a3530;background:#fff;box-shadow:0 28px 60px rgba(0,0,0,.4);}
      :where(#noticePopover)::backdrop{background:rgba(8,20,14,.55);}
      :where(#noticePopover) h2{margin:0 0 8px;color:#a32d2d;}
      :where(#noticePopover.success) h2{color:#1f9a4d;}
      :where(#noticePopover) button{margin-top:18px;padding:10px 26px;border:none;border-radius:10px;color:#fff;
        cursor:pointer;background:#c0392b;font-weight:600;}
      :where(#noticePopover.success) button{background:#2fb862;}
      #noticePopover .nt-wrap{text-align:left;max-height:55vh;overflow:auto;}
      #noticePopover .nt-wrap table{width:100%;border-collapse:collapse;font-size:13px;margin:6px 0 12px;}
      #noticePopover .nt-wrap th,#noticePopover .nt-wrap td{padding:5px 8px;border-bottom:1px solid #ddd;text-align:left;}
      #noticePopover .nt-wrap th{background:#f3f5f7;}
      #noticePopover .nt-wrap h4{margin:12px 0 4px;}
      #noticePopover .nt-wrap .nt-date{color:#1f7a3c;font-weight:700;}
      #noticePopover .nt-wrap .nt-late{color:#b3261e;font-weight:700;}`;
    document.head.appendChild(st);
}

function showNotice(message, title = "Notice!", buttonText = "Close", onClose) {
    // old style used by login: showNotice(msg, 'success' | 'error', { redirect })
    let legacyType = null;
    if (title === "success" || title === "error") {
        legacyType = title;
        const redirect = buttonText && typeof buttonText === "object" ? buttonText.redirect : null;
        title = legacyType === "success" ? "Success!" : "Notice!";
        buttonText = legacyType === "success" ? "Confirm" : "Close";
        if (redirect) {
            onClose = () => { window.location.href = redirect; };
            setTimeout(() => { window.location.href = redirect; }, 1500);   // as before: auto-redirect
        }
    }
    ensureNoticeStyle();
    // remove any existing notice
    document.getElementById("noticePopover")?.remove();

    const box = document.createElement("div");
    box.id = "noticePopover";
    box.setAttribute("popover", "");

    const h2 = document.createElement("h2");
    h2.textContent = title;

    let body;
    if (message instanceof Node) {
        body = message;
        box.style.width = "min(94vw, 680px)";
        box.style.maxHeight = "88vh";
        box.style.overflow = "auto";
    } else {
        body = document.createElement("p");
        body.textContent = message;
    }

    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = buttonText;
    btn.onclick = () => box.hidePopover();

    box.append(h2, document.createElement("hr"), body, btn);
    document.body.appendChild(box);

    // clean up after it closes
    box.addEventListener("toggle", (e) => {
        if (e.newState === "closed") {
            box.remove();
            if (typeof onClose === "function") onClose();
        }
    });

    box.showPopover();
    if (legacyType === "success") { box.classList.add("success"); box.dataset.type = "success"; }
    return box;
}

function showSuccess(message, onClose, title = "Success!") {
    const box = showNotice(message, title, "OK", onClose);
    box.classList.add("success");
    box.dataset.type = "success";
    return box;
}

/* ---------- ALL FORMS: names = letters only, contact = numbers only ---------- */
// letters (any language) + space . ' - so "Ma. Teresa De la Cruz" and "O'Neil" work
const NAME_STRIP = /[^\p{L}\p{M}\s.'’\-]/gu;
const NAME_OK = /^[\p{L}\p{M}]+(?:[ .'’\-]+[\p{L}\p{M}]+)*\.?$/u;

function isValidName(v) { return NAME_OK.test((v || "").trim()); }
function isValidPhone(v) { return /^09\d{9}$/.test((v || "").trim()); }

document.addEventListener("input", (e) => {
    const el = e.target;
    if (!(el instanceof HTMLInputElement) || !el.dataset.validate) return;

    let clean = el.value;
    if (el.dataset.validate === "name") clean = clean.replace(NAME_STRIP, "");
    else if (el.dataset.validate === "phone") clean = clean.replace(/\D/g, "").slice(0, 11);

    if (clean !== el.value) el.value = clean;
});

// local (not UTC) yyyy-mm-dd, so dates are right early in the morning in Manila
function localISO(d = new Date()) {
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Prefill empty date inputs on the forms
document.addEventListener("DOMContentLoaded", () => {
    const today = localISO();
    const plus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return localISO(d); };
    const fill = (sel, value) => document.querySelectorAll(sel).forEach((el) => { if (!el.value) el.value = value; });

    fill('#reservationForm [name="dateFiled"]', today);
    fill('#reservationForm [name="dateOfUse"]', today);
    fill('#reservationForm [name="expectedReturn"]', today);
    fill('#breakageForm [name="date"]', today);
    fill('#breakageForm [name="expectedPayDate"]', plus(7));
    fill('#requisitionForm [name="DateBorrowed"]', today);
    fill('#requisitionForm [name="ExpectedReturnDate"]', today);

    // expected return can never be before the date of use / date borrowed
    const link = (fromSel, toSel) => {
        const from = document.querySelector(fromSel), to = document.querySelector(toSel);
        if (!from || !to) return;
        const sync = () => { to.min = from.value || ""; if (to.value && to.value < from.value) to.value = from.value; };
        from.addEventListener("change", sync); sync();
    };
    link('#reservationForm [name="dateOfUse"]', '#reservationForm [name="expectedReturn"]');
    link('#requisitionForm [name="DateBorrowed"]', '#requisitionForm [name="ExpectedReturnDate"]');
    link('#breakageForm [name="date"]', '#breakageForm [name="expectedPayDate"]');

    // superAdmin: one pop-up per login when something is overdue
    const alertEl = document.getElementById("overdueAlert");
    if (alertEl) {
        const n = parseInt(alertEl.dataset.count, 10) || 0;
        let seen = false;
        try { seen = sessionStorage.getItem("overdueSeen") === "1"; } catch (_) {}
        if (n > 0 && !seen) {
            try { sessionStorage.setItem("overdueSeen", "1"); } catch (_) {}
            showNotice(`${n} item${n === 1 ? " is" : "s are"} overdue (borrowed items, reservations, requisitions or unpaid breakage). Open Notifications to see who.`,
                "Overdue Alert", "Close");
        }
    }
});

/* ==========================================================
   Notifications page: animation + interaction behaviour
   Styling lives in notifications.css
   ========================================================== */
(function () {
  'use strict';

  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* Set as early as possible so hidden "reveal" elements never flash.
     Skipped entirely for reduced motion, so content just shows. */
  if (!reduceMotion) document.documentElement.classList.add('js-anim');

  /* Change these if your Flask routes are named differently.
     Override from the template with: window.NOTIF_CONFIG = { endpoints: {...} } */
  var cfg = window.NOTIF_CONFIG || {};
  var ENDPOINTS = {
    verify: '/verifyUser',
    decline: '/declineUser'
  };
  if (cfg.endpoints) {
    for (var k in cfg.endpoints) ENDPOINTS[k] = cfg.endpoints[k];
  }

  /* ---------- 1. Staggered entrance on scroll ---------- */
  var REVEAL = '.notif-page h1, .notif-card, .notif-empty, .lh-stat, .lh-tabs, .lh-wrap, .lh-table tbody tr';

  function initReveal() {
    if (reduceMotion) return;
    var els = document.querySelectorAll(REVEAL);
    var counters = new Map();

    els.forEach(function (el) {
      var key = el.parentElement;
      var i = counters.get(key) || 0;
      counters.set(key, i + 1);
      el.style.setProperty('--delay', Math.min(i, 8) * 0.06 + 's');
      el.classList.add('reveal');
    });

    /* make the browser register the hidden start state before anything is revealed */
    void document.body.offsetWidth;

    function show(el) {
      void el.offsetWidth;
      el.classList.add('is-visible');
      /* drop the reveal classes afterwards so hover transitions are normal again */
      var delay = parseFloat(el.style.getPropertyValue('--delay')) || 0;
      setTimeout(function () {
        el.classList.remove('reveal', 'is-visible');
        el.style.removeProperty('--delay');
      }, (delay + 0.7) * 1000);
      countUp(el);
    }

    if (!('IntersectionObserver' in window)) {
      els.forEach(show);
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) {
          show(e.target);
          io.unobserve(e.target);
        }
      });
    }, { threshold: 0.08 });
    els.forEach(function (el) { io.observe(el); });
  }

  /* ---------- 2. Count-up numbers in the login stats ---------- */
  function countUp(el) {
    if (!el.classList.contains('lh-stat')) return;
    var b = el.querySelector('b');
    if (!b || b.dataset.counted) return;
    b.dataset.counted = '1';
    var target = parseInt(b.textContent, 10);
    if (isNaN(target) || target === 0) return;

    var start = null, duration = 900;
    b.textContent = '0';
    function step(ts) {
      if (start === null) start = ts;
      var p = Math.min((ts - start) / duration, 1);
      var eased = 1 - Math.pow(1 - p, 3);
      b.textContent = Math.round(target * eased);
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  /* ---------- 3. Button ripple ---------- */
  function initRipple() {
    if (reduceMotion) return;
    document.addEventListener('click', function (e) {
      var btn = e.target.closest('.verify-btn, .decline-btn');
      if (!btn || btn.disabled) return;
      var rect = btn.getBoundingClientRect();
      var size = Math.max(rect.width, rect.height);
      var r = document.createElement('span');
      r.className = 'ripple';
      r.style.width = r.style.height = size + 'px';
      r.style.left = (e.clientX - rect.left - size / 2) + 'px';
      r.style.top = (e.clientY - rect.top - size / 2) + 'px';
      btn.appendChild(r);
      setTimeout(function () { r.remove(); }, 650);
    });
  }

  /* ---------- 4. Remove a card with an exit animation ---------- */
  function removeCard(card, done) {
    if (!card) return;
    var list = card.parentElement;
    function finish() {
      card.remove();
      if (list && !list.querySelector('.notif-card')) {
        var p = document.createElement('p');
        p.className = 'notif-empty';
        p.textContent = list.id === 'flagList' ? 'No flagged attempts.' : 'No pending users.';
        list.appendChild(p);
      }
      if (typeof done === 'function') done();
    }
    if (reduceMotion) return finish();
    card.classList.add('is-leaving');
    setTimeout(finish, 320);
  }

  /* Other scripts (like script.js) can call this from their own handlers */
  window.NotifAnim = { removeCard: removeCard };

  /* ---------- 5. Default button handlers ----------
     Only defined if script.js has not already provided them. */
  function postJSON(url, body) {
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (res) { return res.json(); });
  }

  function defineHandlers() {
    if (typeof window.handleUser !== 'function') {
      window.handleUser = function (userId, action) {
        var card = document.getElementById('user-' + userId);
        var buttons = card ? card.querySelectorAll('button') : [];
        buttons.forEach(function (b) { b.disabled = true; });

        postJSON(ENDPOINTS[action], { userId: userId })
          .then(function (data) {
            if (data.success) {
              removeCard(card);
            } else {
              buttons.forEach(function (b) { b.disabled = false; });
              alert('Could not ' + action + ' user.');
            }
          })
          .catch(function () {
            buttons.forEach(function (b) { b.disabled = false; });
            alert('Server error.');
          });
      };
    }

    if (typeof window.dismissFlag !== 'function') {
      window.dismissFlag = function (btn) {
        removeCard(btn.closest('.flag-card'));
      };
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    initReveal();
    initRipple();
    defineHandlers();
  });
})();

// ================= ITEM IMAGE POP-UP =================
document.addEventListener("DOMContentLoaded", function () {
    const modal = document.getElementById("itemImageModal");
    if (!modal) return; // this page has no pop-up, so do nothing

    const modalImg   = document.getElementById("itemModalImg");
    const title      = document.getElementById("itemModalTitle");
    const closeBtn   = modal.querySelector(".item-modal-close");
    const defaultImg = modal.dataset.default;

    function openModal(cell) {
    title.textContent = cell.dataset.name;
    modalImg.alt = cell.dataset.name;

    // Find which category table was clicked, e.g. "category-toxic"
    const section = cell.closest(".inventory-category");
    const theme = section
        ? [...section.classList].find(c => c.startsWith("category-"))
        : "category-nontoxic";
    modal.dataset.theme = theme;

    modalImg.onerror = function () {
        modalImg.onerror = null;
        modalImg.src = defaultImg;
    };
    modalImg.src = cell.dataset.image;

    modal.classList.add("show");
}

    function closeModal() {
        modal.classList.remove("show");
    }

    // One listener handles every table
    document.addEventListener("click", function (e) {
        const cell = e.target.closest(".item-clickable");
        if (cell) openModal(cell);
    });

    // Close: X button, click on dark background, or Esc key
    closeBtn.addEventListener("click", closeModal);
    modal.addEventListener("click", function (e) {
        if (e.target === modal) closeModal();
    });
    document.addEventListener("keydown", function (e) {
        if (e.key === "Escape") closeModal();
    });
});

// Visual feedback for the "See All" / "See Less" button on the Returning page.
// It does NOT change what the button does: your seeAll() still runs first.
// Add this to returning.html just before </body>:
//   <script src="{{ url_for('static', filename='returning-anim.js') }}"></script>

(function () {
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('#seeAllRtrnBtn');
    if (!btn) return;

    var box = btn.closest('.table-container') || btn.parentElement;

    // restart the "working" animation on every click
    btn.classList.remove('is-working');
    void btn.offsetWidth;
    btn.classList.add('is-working');
    box.classList.remove('is-switching');
    void box.offsetWidth;
    box.classList.add('is-switching');

    // wait one tick so seeAll() has already shown / hidden the rows
    setTimeout(function () {
      // arrow direction: open when the button now says "See Less"
      btn.classList.toggle('is-open', /less/i.test(btn.textContent));

      // stagger the rows that just appeared (rows after the first 10)
      var rows = document.querySelectorAll('#returnTableMain tbody tr.data-row');
      var shown = 0;
      rows.forEach(function (row) {
        if (row.offsetParent === null) return;          // hidden row
        row.style.setProperty('--i', Math.max(0, shown - 10));
        shown++;
        // replay the reveal animation for this row
        row.style.animation = 'none';
        void row.offsetWidth;
        row.style.animation = '';
      });
    }, 0);

    setTimeout(function () {
      btn.classList.remove('is-working');
      box.classList.remove('is-switching');
    }, 600);
  });
})();


/* Inventory: "+N more" shows/hides the extra item codes */
document.addEventListener("click", function (e) {
  const btn = e.target.closest(".code-toggle");
  if (!btn) return;
  const extra = btn.previousElementSibling;
  if (!extra) return;
  extra.hidden = !extra.hidden;
  btn.textContent = extra.hidden ? `+${btn.dataset.more} more` : "show less";
});

/* handlers that templates referenced but nothing defined */
function closeDoc() { closeForm("docModal"); }
function closeScanner() { stopScanner(); }


/* ---------- Notification page: modify an overdue item (like the Returning page) ---------- */
const OVERDUE_ACTIONS = {
  borrow:      { modify: (id) => `/api/borrows/${id}/modify`,      returned: (id) => `/api/logs/${id}/return`,
                 breakage: (id) => `/api/logs/${id}/breakage`,     dateLabel: "New expected return date:" },
  reservation: { modify: (id) => `/api/reservations/${id}/modify`, returned: (id) => `/api/reservations/${id}/return`,
                 breakage: (id) => `/api/overdue/reservation/${id}/breakage`, dateLabel: "New expected return date:" },
  requisition: { modify: (id) => `/api/requisitions/${id}/modify`, returned: (id) => `/api/requisitions/${id}/return`,
                 breakage: (id) => `/api/overdue/requisition/${id}/breakage`, dateLabel: "New expected return date:" },
  breakage:    { modify: (id) => `/api/breakage/${id}/modify`,     returned: (id) => `/api/breakage/${id}/pay`,
                 breakage: null,                                   dateLabel: "New expected date to pay:" },
};

async function overdueRequest(url, body) {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) {
      showNotice(data.error || data.message || "Action failed.");
      return null;
    }
    return data;
  } catch {
    showNotice("Server error.");
    return null;
  }
}

function odField(labelText, input) {
  const wrap = document.createElement("div");
  wrap.style.margin = "8px 0";
  const label = document.createElement("label");
  label.textContent = labelText;
  label.style.display = "block";
  input.style.cssText = "width:100%;box-sizing:border-box;padding:6px;margin-top:4px;";
  wrap.append(label, input);
  return wrap;
}

function odInput(type, value = "") {
  const i = document.createElement("input");
  i.type = type;
  i.value = value;
  return i;
}

function odButton(text, onclick) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = text;
  b.onclick = onclick;
  return b;
}

/* Modify an overdue row: pick what happened (Returned / Breakage report / new date) */
function openOverdueModify(button) {
  const { kind, id, due, who, what } = button.dataset;
  const cfg = OVERDUE_ACTIONS[kind];
  if (!cfg) return;
  const isBreakageCharge = kind === "breakage";

  const wrap = document.createElement("div");
  wrap.style.textAlign = "left";

  const info = document.createElement("p");
  const strong = document.createElement("strong");
  strong.textContent = who || "";
  info.append(strong, document.createTextNode(` — ${what || ""}`));
  const dueLine = document.createElement("p");
  dueLine.style.opacity = ".8";
  dueLine.textContent = `Currently due: ${due}`;
  wrap.append(info, dueLine);

  const panel = document.createElement("div");   // the form for the chosen action

  const pick = document.createElement("select");
  pick.style.cssText = "width:100%;padding:8px;margin:6px 0 10px;";
  const options = isBreakageCharge
    ? [["paid", "Paid"], ["date", "Change date to pay"]]
    : [["returned", "Returned"], ["breakage", "Breakage report"], ["date", "Change due date"]];
  options.forEach(([v, t]) => pick.add(new Option(t, v)));

  const draw = () => {
    panel.innerHTML = "";
    const mode = pick.value;

    if (mode === "returned" || mode === "paid") {
      const msg = document.createElement("p");
      msg.textContent = mode === "paid"
        ? "Mark this breakage charge as paid."
        : "The item came back in good condition.";
      panel.append(msg, odButton(mode === "paid" ? "Confirm Paid" : "Confirm Return", async () => {
        const data = await overdueRequest(cfg.returned(id));
        if (data) showSuccess(data.message || "Done.", () => location.reload());
      }));
    }

    if (mode === "date") {
      const date = odInput("date", localISO(new Date()));
      panel.append(odField(cfg.dateLabel, date), odButton("Save new date", async () => {
        if (!date.value) { showNotice("Please pick a date."); return; }
        const data = await overdueRequest(cfg.modify(id), { date: date.value, expectedReturn: date.value });
        if (data) showSuccess("Date updated to " + date.value + ".", () => location.reload());
      }));
    }

    if (mode === "breakage") {
      const subject = odInput("text");
      const instructor = odInput("text");
      instructor.dataset.validate = "name";
      const course = odInput("text", button.dataset.course || "");
      course.placeholder = "e.g. BSIT 1A";
      const needsItem = kind !== "borrow";
      const item = odInput("text");
      const itemCode = odInput("text");
      const cost = odInput("number", "0");
      cost.min = "0"; cost.step = "0.01";
      const pd = new Date(); pd.setDate(pd.getDate() + 7);
      const pay = odInput("date", localISO(pd));
      const remarks = odInput("text");

      // optional: other students involved (one box each, + Add student for more)
      const memberBox = document.createElement("div");
      const addMember = () => {
        const m = odInput("text");
        m.placeholder = "Name & Student No. (optional)";
        memberBox.appendChild(odField(`Student involved ${memberBox.children.length + 1}:`, m));
      };
      addMember();

      panel.append(odField("Subject:", subject), odField("Instructor:", instructor),
                   odField("Course & Section:", course));
      if (needsItem) {
        panel.append(odField("Broken item:", item), odField("Item code (if known):", itemCode));
      }
      panel.append(
        odField("Unit cost:", cost),
        odField("Expected date to pay:", pay),
        odField("Remarks (what happened):", remarks),
        memberBox,
        odButton("+ Add student", addMember),
      );

      panel.append(odButton("Submit Breakage Report", async () => {
        if (!subject.value.trim() || !instructor.value.trim()) {
          showNotice("Please fill in the subject and instructor.");
          return;
        }
        if (!isValidName(instructor.value)) {
          showNotice("Instructor name must contain letters only.");
          return;
        }
        if (needsItem && !item.value.trim()) {
          showNotice("Please enter the broken item.");
          return;
        }
        const data = await overdueRequest(cfg.breakage(id), {
          subject: subject.value.trim(),
          instructor: instructor.value.trim(),
          courseSection: course.value.trim(),
          item: item.value.trim(),
          itemCode: itemCode.value.trim(),
          unitCost: cost.value,
          expectedPayDate: pay.value,
          remarks: remarks.value.trim(),
          members: Array.from(memberBox.querySelectorAll("input")).map((i) => i.value.trim()).filter(Boolean),
        });
        if (data) showSuccess("Returned and breakage report filed.", () => location.reload());
      }));
    }
  };

  pick.addEventListener("change", draw);
  wrap.append(odField("What happened?", pick), panel);
  draw();

  showNotice(wrap, "Modify overdue item");
}