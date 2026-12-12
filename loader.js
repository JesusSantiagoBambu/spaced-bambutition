// Spaced Bambutition · recepcion publica.
// Esta pagina solo contiene la pantalla de acceso. La app (o el panel del profesor) esta guardada
// en un almacen privado de Supabase y solo se descarga para cuentas aceptadas (o para el profesor).
// Una vez descargada se guarda en el dispositivo para abrir rapido y funcionar sin conexion.
(function () {
  const MODE = document.documentElement.dataset.mode === "panel" ? "panel" : "app";
  const STATE_KEY = "spaced-bambutition-state-v1";
  const CACHE_KEY = `spaced-bambutition-bundle-${MODE}`;
  const STORAGE_PATH = "/storage/v1/object/authenticated/app/";
  const cloud = window.BambuCloud;
  const $ = (selector) => document.querySelector(selector);
  const steps = ["loadingStep", "emailStep", "codeStep", "nameStep", "pendingStep", "notTeacherStep", "offlineStep", "errorStep"];
  let email = "";
  let pendingTimer = null;
  let booted = false;

  // ---------- Copia local de la app ----------

  function readCache() {
    try {
      const bundle = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
      return bundle && bundle.js && bundle.html ? bundle : null;
    } catch {
      return null;
    }
  }

  function writeCache(bundle) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(bundle));
    } catch {}
  }

  function clearCache() {
    try {
      localStorage.removeItem(CACHE_KEY);
    } catch {}
  }

  function download(name) {
    return cloud.auth.request(`${STORAGE_PATH}${name}`);
  }

  // ---------- Pantallas de la recepcion ----------

  function showStep(step, { title, error = "" } = {}) {
    if (booted) return;
    $("#boot").hidden = false;
    steps.forEach((id) => {
      const element = $(`#${id}`);
      if (element) element.hidden = id !== step;
    });
    const titles = {
      loadingStep: "Abriendo la app…",
      emailStep: MODE === "panel" ? "Panel del profesor" : "Entra con tu correo",
      codeStep: MODE === "panel" ? "Panel del profesor" : "Entra con tu correo",
      nameStep: "Un último paso",
      pendingStep: "¡Ya casi!",
      notTeacherStep: "Esta cuenta no es de profesor",
      offlineStep: "Sin conexión",
      errorStep: "No se ha podido abrir",
    };
    $("#bootTitle").textContent = title || titles[step];
    setError(error);
    clearInterval(pendingTimer);
    if (step === "pendingStep") pendingTimer = setInterval(loadAndBoot, 30_000);
    const focus = { emailStep: "#bootEmail", codeStep: "#bootCode", nameStep: "#bootName" }[step];
    if (focus) setTimeout(() => $(focus)?.focus(), 0);
  }

  function isShown(id) {
    const element = $(`#${id}`);
    return Boolean(element && !element.hidden);
  }

  function setError(message) {
    const box = $("#bootError");
    box.textContent = message || "";
    box.hidden = !message;
  }

  function showLogin() {
    const reason = cloud.auth.signedOutReason();
    const notice = reason === "banned"
      ? cloud.auth.bannedMessage
      : reason === "deleted"
        ? cloud.auth.deletedMessage
        : reason === "expired"
          ? "Tu sesión ha caducado. Vuelve a entrar con tu correo."
          : "";
    $("#bootNotice").textContent = notice;
    $("#bootNotice").hidden = !notice;
    $("#bootNotice").classList.toggle("is-alert", reason === "banned" || reason === "deleted");
    showStep(email ? "codeStep" : "emailStep");
  }

  function busy(button, isBusy, label) {
    if (isBusy) {
      button.dataset.label = button.textContent;
      button.textContent = label;
      button.disabled = true;
    } else {
      button.textContent = button.dataset.label || button.textContent;
      button.disabled = false;
    }
  }

  // ---------- Arranque ----------

  function boot(bundle) {
    booted = true;
    clearInterval(pendingTimer);
    const style = document.createElement("style");
    style.id = "bundleStyle";
    style.textContent = bundle.css || "";
    document.head.append(style);
    $("#appRoot").innerHTML = bundle.html;
    $("#boot").hidden = true;
    document.body.classList.add("is-booted");
    if (MODE === "panel") document.body.classList.add("teacher-page");
    const script = document.createElement("script");
    script.textContent = `${bundle.js}\n//# sourceURL=${MODE}.js`;
    document.body.append(script);
  }

  // Comprueba la cuenta y, si todo esta bien, descarga la app y la abre.
  async function loadAndBoot() {
    if (booted) return;
    if (!cloud.auth.user()) return showLogin();
    if (isShown("pendingStep")) setError("");
    else showStep("loadingStep");

    let profile;
    try {
      profile = await cloud.auth.getProfile();
    } catch (error) {
      if (!cloud.auth.user()) return showLogin();
      if (error.code === "offline") return showStep("offlineStep");
      return showStep("errorStep", { error: error.message });
    }
    if (!profile) {
      await cloud.auth.signOut("deleted");
      return showLogin();
    }
    if (profile.banned) {
      await cloud.auth.signOut("banned");
      return showLogin();
    }
    if (MODE === "panel") {
      if (profile.role !== "teacher") {
        $("#notTeacherEmail").textContent = cloud.auth.user()?.email || "";
        return showStep("notTeacherStep");
      }
    } else {
      if (!profile.display_name) return showStep("nameStep");
      if (profile.approved === false) {
        const wasWaiting = isShown("pendingStep");
        showStep("pendingStep");
        if (wasWaiting) setError("Todavía no te he aceptado. Vuelve a probar en un rato.");
        return;
      }
    }

    let bundle;
    try {
      bundle = await download(`${MODE}.json`);
    } catch (error) {
      if (error.code === "offline") return showStep("offlineStep");
      return showStep("errorStep", { error: "No se ha podido descargar la app. Inténtalo de nuevo en unos minutos." });
    }
    if (!bundle || !bundle.js || !bundle.html) {
      return showStep("errorStep", { error: "La app no está disponible ahora mismo. Inténtalo de nuevo en unos minutos." });
    }
    writeCache(bundle);
    boot(bundle);
  }

  // Si hay una version nueva publicada, la descarga y ofrece recargar.
  async function checkForUpdate(current) {
    try {
      const remote = await download(`${MODE}-version.json`);
      if (!remote?.version || remote.version === current.version) return;
      const bundle = await download(`${MODE}.json`);
      if (!bundle?.js || bundle.version !== remote.version) return;
      writeCache(bundle);
      $("#updateBar").hidden = false;
    } catch {}
  }

  function start() {
    if (!cloud?.auth.enabled) return showStep("errorStep", { error: "Falta configurar la conexión con la nube." });
    if (!cloud.auth.user()) return showLogin();
    const cached = readCache();
    if (cached) {
      boot(cached);
      setTimeout(() => checkForUpdate(cached), 2000);
      return;
    }
    loadAndBoot();
  }

  // ---------- Formularios ----------

  $("#bootEmailForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const value = $("#bootEmail").value.trim().toLowerCase();
    if (!value) return;
    const button = $("#bootEmailBtn");
    busy(button, true, "Enviando…");
    try {
      await cloud.auth.sendCode(value, { createUser: MODE === "app" });
      email = value;
      $("#bootEmailEcho").textContent = value;
      $("#bootCode").value = "";
      $("#bootNotice").hidden = true;
      showStep("codeStep");
    } catch (error) {
      setError(error.message);
    } finally {
      busy(button, false);
    }
  });

  $("#bootCodeForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const code = $("#bootCode").value.replace(/\D/g, "");
    if (code.length < 6) return setError("Escribe el código completo que te ha llegado.");
    const button = $("#bootCodeBtn");
    busy(button, true, "Comprobando…");
    try {
      await cloud.auth.verifyCode(email, code);
      email = "";
      if (MODE === "app") {
        await cloud.sync.prepareSignIn({
          resetLocal: () => {
            try {
              localStorage.removeItem(STATE_KEY);
            } catch {}
          },
        });
      }
      await loadAndBoot();
    } catch (error) {
      if (error.code === "banned" || error.code === "deleted") {
        email = "";
        showLogin();
      } else {
        setError(error.message);
      }
    } finally {
      busy(button, false);
    }
  });

  $("#bootResendBtn").addEventListener("click", async () => {
    try {
      await cloud.auth.sendCode(email, { createUser: MODE === "app" });
      setError("Te hemos enviado un código nuevo.");
    } catch (error) {
      setError(error.message);
    }
  });

  $("#bootChangeEmailBtn").addEventListener("click", () => {
    email = "";
    showStep("emailStep");
  });

  $("#bootNameForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = $("#bootName").value.trim();
    if (name.length < 2) return setError("Escribe tu nombre para que sepa quién eres.");
    const button = $("#bootNameBtn");
    busy(button, true, "Guardando…");
    try {
      await cloud.auth.updateName(name);
      await loadAndBoot();
    } catch (error) {
      setError(error.message);
    } finally {
      busy(button, false);
    }
  });

  $("#bootPendingCheckBtn")?.addEventListener("click", async () => {
    const button = $("#bootPendingCheckBtn");
    busy(button, true, "Comprobando…");
    await loadAndBoot();
    busy(button, false);
  });

  document.querySelectorAll("[data-boot-signout]").forEach((button) => {
    button.addEventListener("click", async () => {
      await cloud.auth.signOut();
      showLogin();
    });
  });

  document.querySelectorAll("[data-boot-retry]").forEach((button) => {
    button.addEventListener("click", () => loadAndBoot());
  });

  $("#updateBtn").addEventListener("click", () => location.reload());

  // Si se cierra la sesion con la app abierta (cerrar sesion, bloqueo, cuenta eliminada o caducada),
  // se borra la copia local de la app y se vuelve a la pantalla de acceso.
  cloud?.auth.onChange((user) => {
    if (user) return;
    clearCache();
    if (booted) location.reload();
  });

  // Para la app: si una cuenta deja de estar aceptada mientras la usa.
  window.BambuLoader = {
    mode: MODE,
    installPrompt: null,
    reloadFresh() {
      clearCache();
      location.reload();
    },
  };

  // ---------- Instalacion como app y cache sin conexion ----------

  window.addEventListener("beforeinstallprompt", (event) => {
    if (booted) return;
    event.preventDefault();
    window.BambuLoader.installPrompt = event;
  });

  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    let refreshing = false;
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (refreshing || !hadController) return;
      refreshing = true;
      location.reload();
    });
    navigator.serviceWorker.register("./sw.js").then((registration) => {
      registration.addEventListener("updatefound", () => {
        const worker = registration.installing;
        worker?.addEventListener("statechange", () => {
          if (worker.state === "installed" && navigator.serviceWorker.controller) worker.postMessage({ type: "SKIP_WAITING" });
        });
      });
    }).catch(() => {});
  }

  start();
})();
