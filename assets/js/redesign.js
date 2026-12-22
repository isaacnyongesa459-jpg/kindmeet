/* KindMeet — premium redesign behaviours.
 * Progressive enhancement only: password visibility toggles, accessible
 * validation states and theme-colour sync.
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
      document.documentElement.dataset.theme === "dark" ? "#121214" : "#fafafa"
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

  function enhance() {
    mountPasswordToggles();
    mountValidationStates();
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
