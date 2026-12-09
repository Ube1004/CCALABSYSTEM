
"use strict";

/* =========================
   MOBILE NAVIGATION
========================= */

const menuBtn = document.getElementById("menuBtn");
const navLinks = document.getElementById("navLinks");

menuBtn.addEventListener("click", () => {
    const isOpen = navLinks.classList.toggle("open");

    menuBtn.setAttribute("aria-expanded", String(isOpen));
    menuBtn.textContent = isOpen ? "✕" : "☰";
});

document.querySelectorAll(".nav-links a").forEach(link => {
    link.addEventListener("click", () => {
        navLinks.classList.remove("open");
        menuBtn.setAttribute("aria-expanded", "false");
        menuBtn.textContent = "☰";
    });
});

/* =========================
   FOOTER YEAR
========================= */

document.getElementById("footerYear").textContent =
    new Date().getFullYear();

/* =========================
   PRIVACY, TERMS AND LOGIN MODALS
========================= */

let previouslyFocused = null;

function showModal(id) {
    const modal = document.getElementById(id);

    if (!modal) return;

    previouslyFocused = document.activeElement;
    modal.hidden = false;

    modal.querySelector(".modal-close").focus();
}

function closeModals() {
    document.querySelectorAll(".modal").forEach(modal => {
        modal.hidden = true;
    });

    if (previouslyFocused) {
        previouslyFocused.focus();
        previouslyFocused = null;
    }
}

document.querySelectorAll("[data-modal]").forEach(link => {
    link.addEventListener("click", event => {
        event.preventDefault();

        showModal(link.dataset.modal);
    });
});

document.querySelectorAll(".modal-close").forEach(button => {
    button.addEventListener("click", closeModals);
});

document.querySelectorAll(".modal").forEach(modal => {
    modal.addEventListener("click", event => {
        if (event.target === modal) {
            closeModals();
        }
    });

    modal.addEventListener("keydown", event => {
        if (event.key !== "Tab") return;

        const focusable = [...modal.querySelectorAll(
            "button, a[href], input, select, textarea"
        )].filter(element => !element.disabled);

        if (!focusable.length) return;

        const first = focusable[0];
        const last = focusable[focusable.length - 1];

        if (
            event.shiftKey &&
            document.activeElement === first
        ) {
            event.preventDefault();
            last.focus();
        } else if (
            !event.shiftKey &&
            document.activeElement === last
        ) {
            event.preventDefault();
            first.focus();
        }
    });
});

document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
        closeModals();
    }
});

/* =========================
   SCROLL REVEAL ANIMATIONS
========================= */

const revealElements = document.querySelectorAll(
    ".about-grid, .section-title, .feature-card, " +
    ".doc-card, .step, .scope-grid, " +
    ".analytics-grid, .highlight"
);

const reducedMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)"
).matches;

if (!reducedMotion && "IntersectionObserver" in window) {
    const observer = new IntersectionObserver(
        (entries, observerInstance) => {
            entries.forEach(entry => {
                if (entry.isIntersecting) {
                    entry.target.classList.add("visible");
                    observerInstance.unobserve(entry.target);
                }
            });
        },
        {
            threshold: 0.08
        }
    );

    revealElements.forEach(element => {
        element.classList.add("reveal");
        observer.observe(element);
    });
}





function initStepPopup() {
    var steps = document.querySelectorAll('.step');
    console.log('Steps found:', steps.length);

    var popup = document.createElement('div');
    popup.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,.85);display:none;align-items:center;justify-content:center;flex-direction:column;z-index:999999;cursor:pointer;color:#fff;font-family:sans-serif;';

    var img = document.createElement('img');
    img.style.cssText = 'max-width:90%;max-height:85%;border-radius:8px;';

    var msg = document.createElement('p');

    img.onerror = function () { msg.textContent = 'Image not found: ' + img.getAttribute('src'); };
    img.onload = function () { msg.textContent = ''; };

    popup.appendChild(img);
    popup.appendChild(msg);
    document.body.appendChild(popup);

    popup.addEventListener('click', function () { popup.style.display = 'none'; });

    steps.forEach(function (step, i) {
        step.style.cursor = 'pointer';
        step.addEventListener('click', function () {
            img.src = step.getAttribute('data-image') || 'images/step' + (i + 1) + '.jpg';
            popup.style.display = 'flex';
        });
    });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initStepPopup);
} else {
    initStepPopup();
}


