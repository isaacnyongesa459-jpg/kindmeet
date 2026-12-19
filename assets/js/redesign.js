/* KindMeet — premium redesign behaviours.
 * Progressive enhancement only: password visibility toggles, accessible
 * validation states, subtle card tilt, and theme-colour sync.
 * No network requests, no data collection, no auth/logic changes. */
(() => {
  "use strict";
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  document.body.classList.add("km-redesign");

  /* Keep the browser chrome colour in step with the active theme. */
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  const syncThemeColor = () => {
    if (!themeMeta) return;
    themeMeta.setAttribute(
      "content",
      document.documentElement.dataset.theme === "dark" ? "#100e1c" : "#f5f4fa"
    );
  };
  syncThemeColor();
  new MutationObserver(syncThemeColor).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });

  /* Password visibility toggle (does not alter form submission). */
  function mountPasswordToggles() {
    document.querySelectorAll('input[type="password"]:not([data-km-pw])').forEach((input) => {
      input.dataset.kmPw = "1";
      const wrap = document.createElement("span");
      wrap.className = "km-pw-wrap";
      input.parentNode.insertBefore(wrap, input);
      wrap.appendChild(input);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "km-pw-toggle";
      btn.textContent = "Show";
      btn.setAttribute("aria-label", "Show password");
      btn.setAttribute("aria-pressed", "false");
      btn.addEventListener("click", () => {
        const showing = input.type === "text";
        input.type = showing ? "password" : "text";
        btn.textContent = showing ? "Show" : "Hide";
        btn.setAttribute("aria-label", showing ? "Show password" : "Hide password");
        btn.setAttribute("aria-pressed", String(!showing));
        input.focus({ preventScroll: true });
      });
      wrap.appendChild(btn);
    });
  }

  /* Accessible validation states: mark fields only after interaction. */
  function mountValidationStates() {
    document.querySelectorAll("form .input, form .select").forEach((field) => {
      if (field.dataset.kmValid) return;
      field.dataset.kmValid = "1";
      const update = () => {
        if (!field.value && !field.required) {
          field.removeAttribute("aria-invalid");
          return;
        }
        field.setAttribute("aria-invalid", String(!field.checkValidity()));
      };
      field.addEventListener("blur", update);
      field.addEventListener("input", () => {
        if (field.getAttribute("aria-invalid") === "true") update();
      });
    });
  }

  /* Subtle 3D tilt on cards for fine pointers; disabled for reduced motion. */
  function mountTilt() {
    if (reduceMotion || !finePointer) return;
    document
      .querySelectorAll(".profile-card:not([data-km-tilt]), .explore-tile:not([data-km-tilt])")
      .forEach((card) => {
        card.dataset.kmTilt = "1";
        let frame = 0;
        card.addEventListener("pointermove", (event) => {
          cancelAnimationFrame(frame);
          frame = requestAnimationFrame(() => {
            const rect = card.getBoundingClientRect();
            const x = (event.clientX - rect.left) / rect.width - 0.5;
            const y = (event.clientY - rect.top) / rect.height - 0.5;
            card.style.setProperty("--km-ry", `${(x * 5).toFixed(2)}deg`);
            card.style.setProperty("--km-rx", `${(-y * 5).toFixed(2)}deg`);
            card.classList.add("km-tilt");
          });
        });
        card.addEventListener("pointerleave", () => {
          cancelAnimationFrame(frame);
          card.classList.remove("km-tilt");
          card.style.removeProperty("--km-rx");
          card.style.removeProperty("--km-ry");
        });
      });
  }

  function enhance() {
    mountPasswordToggles();
    mountValidationStates();
    mountTilt();
  }
  enhance();
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      enhance();
    });
  }).observe(document.getElementById("app") || document.body, {
    childList: true,
    subtree: true,
  });
})();
