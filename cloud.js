// Spaced Bambutition: cuenta obligatoria y copia en la nube (Supabase) sin librerias externas.
// Lo usan la recepcion publica (loader.js) y la app/panel una vez descargados.
(function () {
  const config = {
    url: "https://tfcevuazvniujzpsmqfb.supabase.co",
    key: "sb_publishable_Evf2YCQUCfXZ-R0VCkRPzw_FOQhbo23",
  };

  const SESSION_KEY = "spaced-bambutition-auth";
  const META_KEY = "spaced-bambutition-sync";
  const OWNER_KEY = "spaced-bambutition-owner";
  const BANNED_MESSAGE = "Tu acceso a la app está desactivado. Si crees que es un error, escríbeme.";
  const DELETED_MESSAGE = "Tu cuenta ya no existe. Si crees que es un error, escríbeme.";
  const PENDING_MESSAGE = "Tu cuenta está pendiente de que la acepte.";
  const APP_VERSION = "2026-11";
  const enabled = Boolean(config.url && config.key);

  function readJson(key) {
    try {
      return JSON.parse(localStorage.getItem(key) || "null");
    } catch {
      return null;
    }
  }

  function writeJson(key, value) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  }

  class CloudError extends Error {
    constructor(message, code, status) {
      super(message);
      this.code = code;
      this.status = status;
    }
  }

  // ---------- Sesion ----------

  let session = readJson(SESSION_KEY);
  let refreshing = null;
  const REASON_KEY = "spaced-bambutition-signout-reason";
  let signedOutReason = "";

  // El motivo del cierre de sesion sobrevive a la recarga de la pagina para poder mostrarlo en la recepcion.
  function rememberReason(reason) {
    signedOutReason = reason;
    try {
      if (reason) sessionStorage.setItem(REASON_KEY, reason);
      else sessionStorage.removeItem(REASON_KEY);
    } catch {}
  }
  const authListeners = new Set();

  function setSession(next) {
    session = next;
    writeJson(SESSION_KEY, next);
    authListeners.forEach((listener) => listener(currentUser()));
  }

  function currentUser() {
    return session?.user || null;
  }

  function sessionFromAuthResponse(data) {
    const now = Math.floor(Date.now() / 1000);
    return {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: Number(data.expires_at) || now + (Number(data.expires_in) || 3600),
      user: { id: data.user?.id, email: data.user?.email },
    };
  }

  async function getAccessToken() {
    if (!session) return null;
    const now = Math.floor(Date.now() / 1000);
    if (session.expires_at - 60 > now) return session.access_token;
    if (!refreshing) {
      refreshing = (async () => {
        try {
          const data = await raw("/auth/v1/token?grant_type=refresh_token", {
            method: "POST",
            body: { refresh_token: session.refresh_token },
            auth: false,
          });
          setSession(sessionFromAuthResponse(data));
          return session.access_token;
        } catch (error) {
          if (error.status === 400 || error.status === 401 || error.status === 403) {
            rememberReason(isBannedError(error) ? "banned" : "expired");
            setSession(null);
          }
          throw error;
        } finally {
          refreshing = null;
        }
      })();
    }
    return refreshing;
  }

  // ---------- Peticiones ----------

  async function raw(path, { method = "GET", body, auth = true, headers = {} } = {}) {
    if (!enabled) throw new CloudError("La nube no está configurada.", "disabled");
    const requestHeaders = { apikey: config.key, "Content-Type": "application/json", ...headers };
    if (auth) {
      const token = await getAccessToken();
      if (!token) throw new CloudError("Inicia sesión para guardar en la nube.", "no-session");
      requestHeaders.Authorization = `Bearer ${token}`;
    }
    let response;
    try {
      response = await fetch(`${config.url}${path}`, {
        method,
        headers: requestHeaders,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new CloudError("Sin conexión. Se guardará cuando vuelvas a tener internet.", "offline");
    }
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!response.ok) {
      const message = data?.msg || data?.error_description || data?.message || data?.error || `Error ${response.status}`;
      throw new CloudError(message, data?.error_code || data?.code || "http", response.status);
    }
    return data;
  }

  function isBannedError(error) {
    return error?.code === "banned" || error?.code === "user_banned" || String(error?.message || "").toLowerCase().includes("banned");
  }

  function translateAuthError(error) {
    const text = String(error.message || "").toLowerCase();
    if (error.code === "offline") return error.message;
    if (isBannedError(error)) return BANNED_MESSAGE;
    if (text.includes("expired") || text.includes("invalid") || error.code === "otp_expired") return "El código no es válido o ha caducado. Pide uno nuevo.";
    if (text.includes("signup") || text.includes("not found") || error.code === "otp_disabled") return "Ese correo no tiene cuenta. Entra primero desde la app con ese correo.";
    if (text.includes("rate") || error.status === 429) return "Has pedido demasiados códigos seguidos. Espera un minuto y vuelve a intentarlo.";
    if (text.includes("email")) return "Revisa que el correo esté bien escrito.";
    return "No se ha podido completar. Inténtalo de nuevo en unos segundos.";
  }

  const auth = {
    enabled,
    user: currentUser,
    onChange(listener) {
      authListeners.add(listener);
      return () => authListeners.delete(listener);
    },
    async sendCode(email, { createUser = true } = {}) {
      try {
        await raw("/auth/v1/otp", { method: "POST", auth: false, body: { email, create_user: createUser } });
      } catch (error) {
        throw new CloudError(translateAuthError(error), isBannedError(error) ? "banned" : error.code, error.status);
      }
    },
    async verifyCode(email, token) {
      try {
        const data = await raw("/auth/v1/verify", { method: "POST", auth: false, body: { type: "email", email, token } });
        rememberReason("");
        setSession(sessionFromAuthResponse(data));
        return currentUser();
      } catch (error) {
        throw new CloudError(translateAuthError(error), isBannedError(error) ? "banned" : error.code, error.status);
      }
    },
    // Cierra la sesion. Los datos locales se quedan en el dispositivo, marcados como de esta cuenta.
    async signOut(reason = "manual") {
      try {
        if (session) await raw("/auth/v1/logout", { method: "POST" });
      } catch {}
      rememberReason(reason);
      setSession(null);
    },
    signedOutReason: () => {
      if (signedOutReason) return signedOutReason;
      try {
        return sessionStorage.getItem(REASON_KEY) || "";
      } catch {
        return "";
      }
    },
    bannedMessage: BANNED_MESSAGE,
    deletedMessage: DELETED_MESSAGE,
    async getProfile() {
      const user = currentUser();
      if (!user) return null;
      const rows = await raw(`/rest/v1/profiles?id=eq.${user.id}&select=*`);
      return rows?.[0] || null;
    },
    async updateName(displayName) {
      const user = currentUser();
      if (!user) return;
      await raw(`/rest/v1/profiles?id=eq.${user.id}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: { display_name: displayName },
      });
    },
    request: raw,
  };

  // ---------- Sincronizacion de la app del alumno ----------

  let hooks = null;
  let meta = readJson(META_KEY) || { remoteUpdatedAt: null, dirty: false, localChangedAt: null, lastSyncAt: null };
  let pushTimer = null;
  let awaitingApproval = false;
  let syncing = null;
  let status = { state: enabled ? (session ? "idle" : "signed-out") : "disabled", message: "" };

  function saveMeta() {
    writeJson(META_KEY, meta);
  }

  function setStatus(state, message = "") {
    status = { state, message, lastSyncAt: meta.lastSyncAt };
    hooks?.onStatus?.(status);
  }

  function summarize(stateData) {
    const topics = Array.isArray(stateData?.topics) ? stateData.topics : [];
    const history = Array.isArray(stateData?.history) ? stateData.history : [];
    const reviews = history.filter((item) => item.type === "completed").length;
    const dates = history.map((item) => item.completedAt || item.skippedAt || item.redeemedAt).filter(Boolean).sort();
    return { topics: topics.length, reviews, lastActivity: dates[dates.length - 1] || null, points: Number(stateData?.points) || 0 };
  }

  function hasMeaningfulData(stateData) {
    const summary = summarize(stateData);
    return summary.topics > 0 || summary.reviews > 0 || (Array.isArray(stateData?.ivyTasks) && stateData.ivyTasks.length > 0) || (Array.isArray(stateData?.impepinables) && stateData.impepinables.length > 0);
  }

  async function fetchRemote() {
    const user = currentUser();
    const rows = await raw(`/rest/v1/app_states?user_id=eq.${user.id}&select=state,updated_at,client_updated_at`);
    return rows?.[0] || null;
  }

  async function push() {
    const user = currentUser();
    if (!user) return;
    const localChangedAt = meta.localChangedAt || new Date().toISOString();
    const rows = await raw("/rest/v1/app_states?on_conflict=user_id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      body: { user_id: user.id, state: hooks.getState(), client_updated_at: localChangedAt, app_version: APP_VERSION },
    });
    meta.remoteUpdatedAt = rows?.[0]?.updated_at || meta.remoteUpdatedAt;
    if (meta.localChangedAt === localChangedAt) meta.dirty = false;
    meta.lastSyncAt = new Date().toISOString();
    saveMeta();
  }

  function applyRemote(remote) {
    hooks.applyRemote(remote.state);
    meta.remoteUpdatedAt = remote.updated_at;
    meta.dirty = false;
    meta.localChangedAt = remote.client_updated_at || remote.updated_at;
    meta.lastSyncAt = new Date().toISOString();
    saveMeta();
  }

  async function reconcile() {
    let rows;
    try {
      rows = await raw(`/rest/v1/profiles?id=eq.${currentUser().id}&select=*`);
    } catch (error) {
      if (error.code === "offline" || error.code === "no-session") throw error;
      rows = undefined;
    }
    if (Array.isArray(rows) && rows.length === 0) throw new CloudError(DELETED_MESSAGE, "deleted");
    if (rows?.[0]?.banned) throw new CloudError(BANNED_MESSAGE, "banned");
    // Cuenta nueva que el profesor todavia no ha aceptado: no se sube ni se baja nada.
    if (rows?.[0]?.approved === false) throw new CloudError(PENDING_MESSAGE, "pending");
    awaitingApproval = false;
    const remote = await fetchRemote();
    if (!remote) {
      await push();
      return;
    }
    if (meta.remoteUpdatedAt && remote.updated_at === meta.remoteUpdatedAt) {
      if (meta.dirty) await push();
      else {
        meta.lastSyncAt = new Date().toISOString();
        saveMeta();
      }
      return;
    }

    const local = hooks.getState();
    const firstTimeHere = !meta.remoteUpdatedAt;
    const localHasData = hasMeaningfulData(local);
    const remoteHasData = hasMeaningfulData(remote.state);

    if (!remoteHasData && localHasData) {
      await push();
      return;
    }
    if (!localHasData || (!firstTimeHere && !meta.dirty)) {
      applyRemote(remote);
      return;
    }
    // Hay datos distintos aqui y en la nube: decide el alumno.
    const choice = await hooks.onConflict({
      local: { ...summarize(local), changedAt: meta.localChangedAt },
      remote: { ...summarize(remote.state), changedAt: remote.client_updated_at || remote.updated_at },
    });
    if (choice === "local") await push();
    else applyRemote(remote);
  }

  function sync() {
    if (!enabled || !currentUser()) return Promise.resolve();
    if (syncing) return syncing;
    setStatus("syncing");
    syncing = reconcile()
      .then(() => setStatus("synced"))
      .catch((error) => {
        if (isBannedError(error) && currentUser()) {
          auth.signOut("banned");
          return;
        }
        if (error.code === "deleted" && currentUser()) {
          auth.signOut("deleted");
          return;
        }
        if (error.code === "pending" && currentUser()) {
          awaitingApproval = true;
          setStatus("awaiting-approval");
          hooks?.onPending?.();
          return;
        }
        if (!currentUser()) setStatus("signed-out");
        else setStatus(error.code === "offline" ? "offline" : "error", error.message);
      })
      .finally(() => {
        syncing = null;
      });
    return syncing;
  }

  function schedulePush(delay = 2500) {
    if (!enabled || !currentUser() || awaitingApproval) return;
    clearTimeout(pushTimer);
    setStatus("pending");
    pushTimer = setTimeout(() => {
      if (syncing) return schedulePush(1500);
      setStatus("syncing");
      syncing = push()
        .then(() => setStatus("synced"))
        .catch((error) => setStatus(error.code === "offline" ? "offline" : "error", error.message))
        .finally(() => {
          syncing = null;
        });
    }, delay);
  }

  const sync$ = {
    enabled,
    status: () => status,
    init(nextHooks) {
      hooks = nextHooks;
      if (!enabled) return;
      auth.onChange((user) => {
        if (!user) setStatus("signed-out");
      });
      window.addEventListener("online", () => sync());
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") sync();
      });
      setStatus(currentUser() ? "idle" : "signed-out");
      if (currentUser()) {
        if (!readJson(OWNER_KEY)) writeJson(OWNER_KEY, currentUser().id);
        sync();
      }
    },
    hasPendingChanges: () => Boolean(meta.dirty),
    isAwaitingApproval: () => awaitingApproval,
    // Intenta subir los cambios pendientes antes de cerrar sesion. Devuelve true si no queda nada por subir.
    async flush() {
      if (!currentUser()) return !meta.dirty;
      if (awaitingApproval) return true;
      clearTimeout(pushTimer);
      try {
        if (syncing) await syncing;
        if (meta.dirty) await push();
        setStatus("synced");
        return true;
      } catch {
        return false;
      }
    },
    markDirty() {
      meta.dirty = true;
      meta.localChangedAt = new Date().toISOString();
      saveMeta();
      schedulePush();
    },
    syncNow: sync,
    // Tras entrar (desde la recepcion, antes de descargar la app): comprueba bloqueo y aceptacion,
    // y que los datos guardados en este dispositivo sean de esta cuenta. La sincronizacion la hace la app al arrancar.
    async prepareSignIn({ resetLocal } = {}) {
      const user = currentUser();
      const profile = await auth.getProfile();
      if (!profile) {
        await auth.signOut("deleted");
        throw new CloudError(DELETED_MESSAGE, "deleted");
      }
      if (profile.banned) {
        await auth.signOut("banned");
        throw new CloudError(BANNED_MESSAGE, "banned");
      }
      const owner = readJson(OWNER_KEY);
      if (owner && owner !== user.id) {
        // Los datos de este dispositivo son de otra cuenta: no se mezclan.
        resetLocal?.();
        meta = { remoteUpdatedAt: null, dirty: false, localChangedAt: null, lastSyncAt: null };
      } else if (!owner) {
        meta = { remoteUpdatedAt: null, dirty: true, localChangedAt: meta.localChangedAt || new Date().toISOString(), lastSyncAt: null };
      }
      writeJson(OWNER_KEY, user.id);
      saveMeta();
      return profile;
    },
  };

  window.BambuCloud = { auth, sync: sync$, CloudError };
})();
