import { initializeApp } from "https://www.gstatic.com/firebasejs/12.7.0/firebase-app.js";

import {
  browserLocalPersistence,
  browserSessionPersistence,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/12.7.0/firebase-auth.js";

import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  query,
  where
} from "https://www.gstatic.com/firebasejs/12.7.0/firebase-firestore.js";

import {
  getFunctions,
  httpsCallable
} from "https://www.gstatic.com/firebasejs/12.7.0/firebase-functions.js";

import {
  getBlob,
  getStorage,
  ref as storageRef,
  uploadBytes
} from "https://www.gstatic.com/firebasejs/12.7.0/firebase-storage.js";

import {
  authorizeOperationsSession,
  isValidPortalOfficer,
  portalOfficerSessionProfile,
  portalDeniedMessage,
  isSuperadmin,
  hasPermission,
  normalizePlate,
  validatedEvidencePaths,
  VEHICLE_TYPES,
  plateValidationMessage,
  canConsultNational,
  canConsultNationalSuspicious,
  matchesVehicleType,
  matchesVehicleSearch,
  vehicleTypeText,
  localDayRange,
  isOwnRecord
} from "./portal-policy.mjs?v=20261225-3";

import {
  renderInstitutionalManagement
} from "./institutional-management.mjs?v=20261225-3";
import { renderRecordHistory, renderUnitEvidence } from "./record-history.mjs?v=20261222-1";
import { createPortalDirectory } from "./portal-directory.mjs?v=20261225-3";
import {
  SESSION_STATES,
  createSessionManager,
  isBlockedProfile,
  readSources
} from "./session-manager.mjs?v=20261122-2";


/* =========================================================
   FIREBASE
   ========================================================= */

const firebaseConfig = Object.freeze({
  projectId: "skano-app-e734d",
  appId: "1:663221835822:web:339ba87801334f55b1e7bf",
  storageBucket: "skano-app-e734d.firebasestorage.app",
  apiKey: "AIzaSyAB9eiXvC5EifYp0P_ZxtI8HIwdVsPXTF4",
  authDomain: "skano-app-e734d.firebaseapp.com",
  messagingSenderId: "663221835822",
  measurementId: "G-3QJ70H0TQ3"
});


const app =
  initializeApp(firebaseConfig);


if (
  app.options.projectId !==
  "skano-app-e734d"
) {
  throw new Error(
    "Proyecto Firebase no autorizado."
  );
}


// La sesión se guarda primero en localStorage. En algunos navegadores
// IndexedDB falla al escribir ("Error thrown when writing to IndexedDB",
// app/idb-set) y Firebase interpreta la lectura fallida como un cierre de
// sesión, expulsando al usuario sin mensaje. Una sesión ya guardada en
// IndexedDB se migra sola al primer almacenamiento disponible.
const auth =
  initializeAuth(app, {
    persistence: [
      browserLocalPersistence,
      indexedDBLocalPersistence,
      browserSessionPersistence
    ]
  });

const db =
  getFirestore(app);

const functions =
  getFunctions(
    app,
    "us-central1"
  );

const storage = getStorage(app);


/* =========================================================
   CLOUD FUNCTIONS
   ========================================================= */

const rawCallables =
  Object.freeze({

    deactivateVehicle:
      httpsCallable(
        functions,
        "deactivateOperationsVehicle"
      ),

    exportVehicles:
      httpsCallable(
        functions,
        "exportOperationsVehicles"
      ),

    reviewRequest:
      httpsCallable(
        functions,
        "reviewInstitutionalRequest"
      ),

    listSuspicious: httpsCallable(functions, "listInstitutionalSuspiciousVehicles"),
    getSuspicious: httpsCallable(functions, "getInstitutionalSuspiciousVehicle"),
    createSuspicious: httpsCallable(functions, "createInstitutionalSuspiciousVehicle"),
    approveSuspicious: httpsCallable(functions, "approveInstitutionalSuspiciousVehicle"),
    rejectSuspicious: httpsCallable(functions, "rejectInstitutionalSuspiciousVehicle"),
    closeSuspicious: httpsCallable(functions, "closeInstitutionalSuspiciousVehicle"),

    listInstitutionalStolen: httpsCallable(functions, "listInstitutionalStolenVehicles"),
    listNationalActive: httpsCallable(functions, "listNationalActiveVehicles"),
    getInstitutionalStolen: httpsCallable(functions, "getInstitutionalStolenVehicle"),
    createInstitutionalStolen: httpsCallable(functions, "createInstitutionalStolenVehicle"),
    approveInstitutionalStolen: httpsCallable(functions, "approveInstitutionalStolenVehicle"),
    rejectInstitutionalStolen: httpsCallable(functions, "rejectInstitutionalStolenVehicle"),
    closeInstitutionalStolen: httpsCallable(functions, "closeInstitutionalStolenVehicle"),

    // Gestión compartida con la app (auditada en backend).
    updateInstitutionalVehicle: httpsCallable(functions, "updateInstitutionalVehicle"),
    correctInstitutionalVehiclePlate: httpsCallable(functions, "correctInstitutionalVehiclePlate"),
    setInstitutionalRecordMunicipalAccess: httpsCallable(functions, "setInstitutionalRecordMunicipalAccess"),
    recordHistory: httpsCallable(functions, "getInstitutionalRecordHistory"),

    // Funcionarios del portal (acceso web por unidad).
    manageDirectory: httpsCallable(functions, "managePortalDirectory"),
    portalEvidence: httpsCallable(functions, "portalEvidence")

  });

// Fuera de `callables`: se usa para validar la sesión, antes de autorizarla.
const portalOfficerSession = httpsCallable(functions, "getPortalOfficerSession");

// Toda llamada protegida pasa por el gestor de sesión: si la autorización
// no está confirmada no se ejecuta, y si el servidor responde que la sesión
// no es válida se re-verifica (sin cerrar sesión por un error temporal).
const callables = Object.freeze(Object.fromEntries(
  Object.entries(rawCallables).map(([name, callable]) => [
    name,
    async (payload) => {
      if (!session.canOperate()) {
        session.revalidate({ force: true, reason: `call:${name}` });
        throw Object.assign(
          new Error("Verificando tu acceso. Reintenta en unos segundos."),
          { code: "functions/unavailable", details: { reason: "session_unverified" } }
        );
      }
      try {
        return await callable(payload);
      } catch (error) {
        const accessLost = /^portal_(access|email|unit)_/.test(String(error?.details?.reason || ""));
        if (accessLost || String(error?.code || "").endsWith("unauthenticated")) {
          session.revalidate({ force: true, reason: `call:${name}` });
        }
        throw error;
      }
    },
  ])
));


/* =========================================================
   ESTADO
   ========================================================= */

const state = {

  profile: null,

  user: null,

  vehicles: [],

  institutionalStolen: [],

  requests: [],

  suspicious: [],

  suspiciousOwn: [],

  suspiciousNational: [],

  suspiciousCursor: null,
  suspiciousEvidenceUrls: [],
  suspiciousEvidenceIndex: 0,

  selectedSuspicious: null,

  pendingSuspiciousAction: null,

  selectedVehicle: null,

  selectedRequest: null,

  pendingRequestDecision: null,

  validated: false

};


/* =========================================================
   HELPERS DOM
   ========================================================= */

const $ =
  (
    selector,
    root = document
  ) =>
    root.querySelector(
      selector
    );


const $$ =
  (
    selector,
    root = document
  ) =>
    [
      ...root.querySelectorAll(
        selector
      )
    ];


/* =========================================================
   FECHAS
   ========================================================= */

const safeDate =
  value => {

    const date =
      value?.toDate?.() ??
      (
        value
          ? new Date(value)
          : null
      );


    return (
      date &&
      !Number.isNaN(
        date.getTime()
      )
    )
      ? new Intl.DateTimeFormat(
          "es-CL",
          {
            dateStyle:
              "medium"
          }
        ).format(
          date
        )
      : "—";
  };


/* =========================================================
   LOG TÉCNICO
   ========================================================= */

const technicalError =
  (
    scope,
    error
  ) =>
    console.error(
      `[SKANO:${scope}]`,
      error?.code ||
        "unknown",
      error?.message ||
        "Error"
    );


/* =========================================================
   ERRORES LIMPIOS
   ========================================================= */

const cleanError =
  (
    error,
    fallback
  ) => {

    if (
      error?.code?.includes(
        "unauthenticated"
      )
    ) {
      return (
        "Sesión expirada. " +
        "Vuelve a ingresar."
      );
    }


    if (
      error?.code?.includes(
        "permission-denied"
      )
    ) {
      return (
        "Permiso insuficiente " +
        "para realizar esta operación."
      );
    }


    if (
      error?.code?.includes(
        "already-exists"
      )
    ) {
      return (
        "Ya existe un vehículo " +
        "con esa patente."
      );
    }


    if (
      error?.code?.includes(
        "failed-precondition"
      )
    ) {
      return (
        "La solicitud ya fue procesada " +
        "o cambió de estado."
      );
    }


    return fallback;
  };


/* =========================================================
   BOTONES OCUPADOS
   ========================================================= */

function setBusy(
  button,
  busy,
  label
) {

  if (!button) {
    return;
  }


  if (busy) {

    button.dataset.original =
      button.textContent;

  }


  button.disabled =
    busy;


  button.textContent =
    busy
      ? label
      : (
          button.dataset.original ||
          button.textContent
        );
}


/* =========================================================
   AVISOS
   ========================================================= */

function notice(
  message,
  type = "success"
) {

  const node =
    $("#notice");


  if (!node) {
    return;
  }


  node.textContent =
    message;


  node.className =
    `notice ${type}`;


  node.hidden =
    false;


  clearTimeout(
    notice.timer
  );


  notice.timer =
    setTimeout(
      () => {

        node.hidden =
          true;

      },
      5000
    );
}


/* =========================================================
   PERMISOS
   ========================================================= */

function permission(
  name
) {

  return hasPermission(
    state.profile,
    name
  );
}


function enforcePermissions() {

  $$(
    "[data-permission]"
  ).forEach(
    node => {

      node.hidden =
        !permission(
          node.dataset.permission
        );

    }
  );

  $$(
    "[data-operations-only]"
  ).forEach(
    node => {

      node.hidden =
        state.profile?.is_institutional === true;

    }
  );

  $$("[data-superadmin-only]").forEach(node => {
    node.hidden = !isSuperadmin(state.profile);
  });
}


/* =========================================================
   LEER PERFILES DE AUTORIZACIÓN
   Cada fuente se lee por separado (session-manager.readSources):
   - documento inexistente o permission-denied: definitivo (sin perfil)
   - error de red o de servicio: indeterminado -> NO se decide la
     revocación ni se cierra sesión.
   ========================================================= */

async function readAuthorizationProfiles(user) {
  const read = (collectionName) => async () => {
    const snap = await getDoc(doc(db, collectionName, user.uid));
    return snap.exists() ? snap.data() : null;
  };
  return readSources({
    staffProfile: read("staff_accounts"),
    adminProfile: read("admins"),
    userProfile: read("users"),
    officerProfile: read("police_officers"),
    // Solo las cuentas marcadas por SKANO consultan esta función: el resto
    // de los usuarios no depende de ella para iniciar sesión.
    portalOfficer: async () => {
      const token = await user.getIdTokenResult();
      if (token?.claims?.portal_officer !== true) return null;
      return (await portalOfficerSession()).data || null;
    },
  });
}

function authorizeSession(claims, values) {
  const { staffProfile, adminProfile, userProfile, officerProfile, portalOfficer } = values;
  state.portalDenied = portalDeniedMessage(portalOfficer);
  if (!authorizeOperationsSession(claims, staffProfile, adminProfile, userProfile, officerProfile, portalOfficer)) {
    return null;
  }
  return buildSessionProfile(staffProfile, adminProfile, userProfile, officerProfile, portalOfficer) || null;
}

function sessionBlocked(values) {
  return Object.values(values || {}).some((profile) => isBlockedProfile(profile));
}


/* =========================================================
   CONSTRUIR PERFIL DE SESIÓN
   ========================================================= */

function buildSessionProfile(
  staffProfile,
  adminProfile,
  userProfile,
  officerProfile,
  portalOfficer = null
) {

  const isAdmin =

    adminProfile?.active ===
      true &&

    [
      "admin",
      "superadmin"
    ].includes(
      adminProfile?.role
    );


  if (isAdmin) {

    return {

      ...adminProfile,

      is_admin:
        true,

      is_institutional:
        false,

      status:
        "active"

    };

  }


  const isStaff =
    staffProfile?.role === "operations_staff" &&
    staffProfile?.status === "active";


  if (isStaff) {

    return {

      ...staffProfile,

      is_admin:
        false,

      is_institutional:
        false

    };

  }


  if (isValidPortalOfficer(portalOfficer)) {
    return portalOfficerSessionProfile(portalOfficer);
  }


  const isInstitutional =
    userProfile?.role === "police" &&
    userProfile?.police_verified === true &&
    userProfile?.institutional_status === "approved" &&
    officerProfile?.status === "active" &&
    officerProfile?.verified === true;


  if (isInstitutional) {

    return {

      ...userProfile,
      ...officerProfile,

      role:
        "institutional_vehicle_manager",

      status:
        "active",

      is_admin:
        false,

      is_institutional:
        true,

      full_name:
        officerProfile?.full_name ||
        userProfile?.full_name ||
        userProfile?.name ||
        null,

      institution:
        officerProfile?.institution ||
        userProfile?.institution ||
        "Institución acreditada",

      permissions: {

        suspicious_vehicles_read:
          true,

        suspicious_vehicles_create:
          (officerProfile?.can_manage_vehicles === true && officerProfile?.vehicle_manager_status === "active"),

        suspicious_vehicles_review:
          false,

        suspicious_vehicles_deactivate:
          false,

        vehicles_read:
          true,

        vehicles_create:
          (officerProfile?.can_manage_vehicles === true && officerProfile?.vehicle_manager_status === "active"),

        vehicles_deactivate:
          false,

        vehicles_export:
          false,

        institutional_requests_read:
          false,

        institutional_requests_review:
          false

      }

    };

  }


  return null;
}


/* =========================================================
   SESIÓN — gestor centralizado (session-manager.mjs)
   - Permite: operations_staff válido, admin/superadmin activo,
     funcionario institucional acreditado. NO autoriza por correo
     ni solo por estar autenticado.
   - Errores temporales: la sesión sigue abierta, aviso + REINTENTAR,
     operaciones protegidas en pausa.
   - Cierre solo por decisión del usuario, sesión inválida confirmada
     por Firebase, cuenta bloqueada o autorización retirada.
   ========================================================= */

const SESSION_MESSAGES = Object.freeze({
  [SESSION_STATES.REVOKED]:
    "Tu acceso al Portal de Operaciones SKANO no está autorizado o fue retirado.",
  [SESSION_STATES.BLOCKED]:
    "Tu cuenta está bloqueada o deshabilitada. Contacta a un administrador SKANO.",
  [SESSION_STATES.AUTH_INVALID]:
    "Tu sesión ya no es válida. Vuelve a iniciar sesión.",
});

let portalLoadedForUid = null;
let portalLoadedScope = "";
const officerScope = profile => profile?.is_portal_officer === true
  ? JSON.stringify([profile.unit_id, profile.permissions])
  : "";
let pendingLoginMessage = "";

function showLogin(message = "") {
  $("#portalView").hidden = true;
  $("#loadingView").hidden = true;
  $("#loginView").hidden = false;
  $("#loginMessage").textContent = message;
}

function showLoading(message, { retry = false } = {}) {
  $("#loginView").hidden = true;
  $("#portalView").hidden = true;
  $("#loadingView").hidden = false;
  if ($("#loadingMessage")) $("#loadingMessage").textContent = message;
  if ($("#loadingRetry")) $("#loadingRetry").hidden = !retry;
  if ($("#loadingLogout")) $("#loadingLogout").hidden = !retry;
}

function setSessionBanner(text, { retry = true } = {}) {
  const banner = $("#sessionBanner");
  if (!banner) return;
  if (!text) {
    banner.hidden = true;
    return;
  }
  $("#sessionBannerText").textContent = text;
  if ($("#sessionRetry")) $("#sessionRetry").hidden = !retry;
  banner.hidden = false;
}

function applyProfile(profile, user) {
  const displayName =
    profile?.full_name ||
    profile?.name ||
    user?.displayName ||
    user?.email?.split("@")[0] ||
    "funcionario";
  $("#welcomeName").textContent = displayName;
  $("#sidebarName").textContent = displayName;
  $("#sidebarEmail").textContent = user?.email || "";
  const displayRole = profile?.is_admin === true
    ? (profile?.role === "superadmin" ? "SUPERADMIN" : "ADMINISTRADOR")
    : profile?.is_portal_officer === true
      ? [profile.institution, profile.unit_name, profile.unit_commune].filter(Boolean).join(" · ")
    : profile?.is_institutional === true
      ? "ACCESO INSTITUCIONAL"
      : "OPERADOR DE CONTROL";
  $("#sidebarRole").textContent = displayRole;
  $("#topbarOperator").textContent = displayName;
  $("#topbarRole").textContent = displayRole;
  if (profile?.is_portal_officer === true && profile.rank) {
    $("#sidebarName").textContent = `${profile.rank} ${displayName}`;
  }
  enforcePermissions();
}

// Las acreditaciones no se muestran en el inicio (allí solo se usa su
// conteo): se cargan al abrir la sección o en segundo plano después.
let requestsLoad = null;
function ensureRequestsLoaded() {
  if (!permission("institutional_requests_read")) return Promise.resolve();
  if (!requestsLoad) {
    requestsLoad = loadRequests().catch(error => {
      requestsLoad = null;
      technicalError("requests-read", error);
    });
  }
  return requestsLoad;
}

async function loadPortalData() {
  // Primero lo visible en el inicio; cada carga informa su propio error y
  // ninguna cierra la sesión.
  requestsLoad = null;
  await Promise.allSettled([
    loadVehicles(),
    permission("suspicious_vehicles_read") ? loadSuspiciousVehicles({ reset: true }) : Promise.resolve(),
    loadDashboardAggregates(),
    isSuperadmin(state.profile) ? directory.load() : Promise.resolve(),
  ]);
  renderRecentMovements();
  setTimeout(() => { if (state.validated) ensureRequestsLoaded(); }, 3000);
}

function renderSession(snapshot) {
  const sameUser = auth.currentUser && auth.currentUser.uid === snapshot.uid;
  state.user = sameUser ? auth.currentUser : null;
  state.profile = snapshot.profile;
  state.validated =
    snapshot.state === SESSION_STATES.VALID ||
    snapshot.state === SESSION_STATES.REVALIDATING;

  switch (snapshot.state) {
    case SESSION_STATES.CHECKING:
      if (portalLoadedForUid !== snapshot.uid) showLoading("Validando acceso operativo…");
      break;

    case SESSION_STATES.VALID:
      setSessionBanner("");
      applyProfile(snapshot.profile, state.user);
      if (portalLoadedForUid === snapshot.uid && officerScope(snapshot.profile) !== portalLoadedScope) {
        // SKANO cambió su unidad o permisos con la sesión abierta: se cierra
        // lo que esté a la vista y se vuelve a cargar con el alcance nuevo.
        $$("dialog[open]").forEach(dialog => dialog.close());
        state.vehicles = [];
        state.suspicious = [];
        state.suspiciousOwn = [];
        state.suspiciousNational = [];
        renderVehicles();
        renderSuspiciousVehicles();
        showView("dashboard");
        loadPortalData();
      }
      portalLoadedScope = officerScope(snapshot.profile);
      if (portalLoadedForUid !== snapshot.uid) {
        portalLoadedForUid = snapshot.uid;
        $("#loadingView").hidden = true;
        $("#loginView").hidden = true;
        $("#portalView").hidden = false;
        loadPortalData();
      }
      break;

    case SESSION_STATES.REVALIDATING:
      break;

    case SESSION_STATES.DEGRADED:
      if (portalLoadedForUid === snapshot.uid && snapshot.profile) {
        setSessionBanner(
          navigator.onLine === false
            ? "Sin conexión a Internet. Tu sesión sigue abierta; las operaciones protegidas se reanudan al confirmar tu acceso."
            : "No fue posible confirmar tu acceso en este momento. Tu sesión sigue abierta; las operaciones protegidas quedan en pausa."
        );
      } else {
        showLoading(
          "No fue posible validar tu acceso en este momento (conexión o servicio). Tu sesión sigue abierta.",
          { retry: true }
        );
      }
      break;

    case SESSION_STATES.REVOKED:
    case SESSION_STATES.BLOCKED:
    case SESSION_STATES.AUTH_INVALID:
      portalLoadedForUid = null;
      pendingLoginMessage =
        (snapshot.state === SESSION_STATES.REVOKED && state.portalDenied) ||
        SESSION_MESSAGES[snapshot.state];
      setSessionBanner("");
      showLogin(pendingLoginMessage);
      break;

    default: // idle / signed_out
      portalLoadedForUid = null;
      setSessionBanner("");
      showLogin(pendingLoginMessage);
      pendingLoginMessage = "";
  }
}

const session = createSessionManager({
  getToken: (user, forceRefresh) => user.getIdTokenResult(forceRefresh),
  readProfiles: readAuthorizationProfiles,
  authorize: authorizeSession,
  isBlocked: sessionBlocked,
  signOut: () => signOut(auth),
  onChange: renderSession,
});

/* =========================================================
   AUTH STATE
   Firebase Auth conserva la sesión (persistencia oficial, también
   entre pestañas). Si cambia el usuario, el gestor descarta todo lo
   del usuario anterior.
   ========================================================= */

onAuthStateChanged(auth, (user) => {
  if (user && session.snapshot.uid === user.uid && session.snapshot.state !== SESSION_STATES.IDLE) {
    return; // mismo usuario: el gestor ya lo está validando o validó
  }
  session.start(user || null);
});


/* =========================================================
   LOGIN
   ========================================================= */

$("#loginForm").addEventListener(
  "submit",
  async event => {

    event.preventDefault();


    const button =
      $("#loginButton");


    const email =
      $("#email")
        .value
        .trim();


    const password =
      $("#password")
        .value;


    $("#loginMessage").textContent =
      "";


    /*
     * No permite enviar formulario
     * sin ambos campos.
     */

    if (
      !email ||
      !password
    ) {

      $("#loginMessage").textContent =
        "Debes ingresar correo electrónico y contraseña.";

      return;

    }


    setBusy(
      button,
      true,
      "VALIDANDO…"
    );


    try {

      /*
       * Firebase Authentication exige
       * correo + contraseña correcta.
       */

      await signInWithEmailAndPassword(
        auth,
        email,
        password
      );


      $("#password").value =
        "";

    } catch (error) {

      technicalError(
        "login",
        error
      );


      $("#password").value =
        "";


      $("#loginMessage").textContent =

        error?.code ===
        "auth/invalid-credential"

          ? (
              "Correo o contraseña " +
              "incorrectos."
            )

          : (
              "No fue posible " +
              "iniciar sesión."
            );

    } finally {

      setBusy(
        button,
        false
      );

    }
  }
);


/* =========================================================
   RESTABLECER CONTRASEÑA
   ========================================================= */

$("#forgotPasswordButton").addEventListener(
  "click",
  async () => {

    const email =
      $("#email")
        .value
        .trim();


    const message =
      $("#loginMessage");


    message.classList.remove(
      "neutral"
    );


    if (!email) {

      message.textContent =
        "Ingresa tu correo electrónico para continuar.";


      $("#email").focus();


      return;
    }


    const button =
      $("#forgotPasswordButton");


    setBusy(
      button,
      true,
      "ENVIANDO…"
    );


    message.textContent =
      "";


    try {

      await sendPasswordResetEmail(
        auth,
        email
      );

    } catch (error) {

      technicalError(
        "password-reset",
        error
      );

    } finally {

      /*
       * Mensaje neutro:
       * no revela si una cuenta existe.
       */

      message.textContent =
        "Si el correo corresponde a una cuenta autorizada, recibirás instrucciones para restablecer tu contraseña.";


      message.classList.add(
        "neutral"
      );


      setBusy(
        button,
        false
      );

    }
  }
);


/* =========================================================
   LOGOUT
   ========================================================= */

$("#logoutButton").addEventListener(
  "click",
  async () => {

    await session.signOutVoluntary().catch(() => {});

    location.replace(
      "/portal-operaciones/"
    );

  }
);


/* =========================================================
   NAVEGACIÓN
   ========================================================= */

function showView(
  name
) {

  if (
    name === "vehicles" &&
    !permission("vehicles_read")
  ) {

    return notice(
      "Tu sesión no tiene acceso a vehículos con encargo.",
      "error"
    );

  }


  if (
    name === "administration" &&
    state.profile?.is_institutional === true
  ) {

    return notice(
      "Esta sección está reservada para Operaciones SKANO.",
      "error"
    );

  }


  if (
    name ===
      "requests" &&

    !permission(
      "institutional_requests_read"
    )
  ) {

    return notice(
      "No tienes permiso para acceder a acreditaciones.",
      "error"
    );

  }


  if (
    name ===
      "exports" &&

    !permission(
      "vehicles_export"
    )
  ) {

    return notice(
      "No tienes permiso para exportar.",
      "error"
    );

  }

  if (name === "directory" && !isSuperadmin(state.profile)) {
    return notice("Esta sección está reservada para el administrador general de SKANO.", "error");
  }

  if (name === "suspicious" && !permission("suspicious_vehicles_read")) {
    return notice("No tienes permiso para consultar vehículos sospechosos.", "error");
  }


  $$(
    ".view"
  ).forEach(
    node => {

      node.classList.toggle(
        "active",
        node.dataset.panel ===
          name
      );

    }
  );


  $$(
    ".nav-item"
  ).forEach(
    node => {

      node.classList.toggle(
        "active",
        node.dataset.view ===
          name
      );

    }
  );


  const sidebar =
    $(".sidebar");


  if (sidebar) {

    sidebar.classList.remove(
      "open"
    );

  }

  if (name === "requests") ensureRequestsLoaded();
}


/* =========================================================
   BOTONES NAVEGACIÓN
   ========================================================= */

$$(
  ".nav-item"
).forEach(
  button => {

    button.addEventListener(
      "click",
      () => {

        showView(
          button.dataset.view
        );

      }
    );

  }
);


$$(
  "[data-go]"
).forEach(
  button => {

    button.addEventListener(
      "click",
      () => {

        showView(
          button.dataset.go
        );

      }
    );

  }
);


/* =========================================================
   MENÚ MÓVIL
   ========================================================= */

$("#menuButton").addEventListener(
  "click",
  () => {

    $(".sidebar")
      ?.classList
      .toggle(
        "open"
      );

  }
);


/* =========================================================
   RELOJ
   ========================================================= */

function updateClock() {

  const clock =
    $("#clock");


  if (!clock) {
    return;
  }


  clock.textContent =
    new Intl.DateTimeFormat(
      "es-CL",
      {
        dateStyle:
          "medium",

        timeStyle:
          "short"
      }
    ).format(
      new Date()
    );
}


updateClock();


setInterval(
  updateClock,
  1000
);


/* =========================================================
   DASHBOARD OPERACIONAL
   ========================================================= */

function toJsDate(value) {
  const date = value?.toDate?.() ?? (value ? new Date(value) : null);
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

function vehicleIsActive(vehicle) {
  if (vehicle?._institutionalStolen === true) {
    return vehicle?.status === "approved";
  }

  return vehicle?.active !== false && vehicle?.status !== "inactive";
}

function vehiclePlate(vehicle) {
  return normalizePlate(vehicle?.plate || vehicle?.plate_normalized || vehicle?.id || "");
}

function vehicleTimestamp(vehicle) {
  return toJsDate(vehicle?.updated_at || vehicle?.created_at || vehicle?.reported_at || vehicle?.recovered_at);
}

function refreshVehicleMetrics() {
  const active = state.vehicles.filter(vehicleIsActive).length;
  const inactive = Math.max(0, state.vehicles.length - active);
  const recentThreshold = Date.now() - (7 * 24 * 60 * 60 * 1000);
  const recent = state.vehicles.filter(vehicle => {
    const date = toJsDate(vehicle?.created_at || vehicle?.reported_at || vehicle?.updated_at);
    return date && date.getTime() >= recentThreshold;
  }).length;

  if ($("#activeVehiclesCount")) $("#activeVehiclesCount").textContent = String(active);
  if ($("#inactiveVehiclesCount")) $("#inactiveVehiclesCount").textContent = String(inactive);
  if ($("#recentVehiclesCount")) $("#recentVehiclesCount").textContent = String(recent);
}

async function safeCount(queryRef, fallback = 0) {
  try {
    const snapshot = await getCountFromServer(queryRef);
    return snapshot.data().count;
  } catch (error) {
    technicalError("dashboard-count", error);
    return fallback;
  }
}

async function loadDashboardAggregates() {
  const jobs = [];

  if (permission("suspicious_vehicles_read")) {
    const statuses = ["pending_review", "approved", "rejected", "closed"];
    const ids = ["#pendingSuspiciousCount", "#approvedSuspiciousCount", "#rejectedSuspiciousCount", "#closedSuspiciousCount"];

    statuses.forEach((status, index) => {
      const fallback = state.suspicious.filter(item => item.status === status).length;

      if (state.profile?.is_institutional === true) {
        const node = $(ids[index]);
        if (node) node.textContent = String(fallback);
        return;
      }

      const countQuery = query(
        collection(db, "institutional_vehicle_submissions"),
        where("report_type", "==", "suspicious_vehicle"),
        where("status", "==", status)
      );
      jobs.push(
        safeCount(countQuery, fallback).then(count => {
          const node = $(ids[index]);
          if (node) node.textContent = String(count);
        })
      );
    });
  }

  if (permission("institutional_requests_read")) {
    const pendingQuery = query(
      collection(db, "institutional_requests"),
      where("status", "==", "pending")
    );
    jobs.push(
      safeCount(pendingQuery, state.requests.length).then(count => {
        if ($("#pendingRequestsCount")) $("#pendingRequestsCount").textContent = String(count);
      })
    );
  }

  refreshVehicleMetrics();
  await Promise.allSettled(jobs);
}

function renderRecentMovements() {
  const container = $("#recentMovements");
  if (!container) return;

  const movements = [];

  if (permission("vehicles_read")) {
    state.vehicles.forEach(vehicle => {
      const date = vehicleTimestamp(vehicle);
      if (!date) return;
      const active = vehicleIsActive(vehicle);
      movements.push({
        date,
        kind: "encargo",
        typeLabel: "ENCARGO",
        title: vehiclePlate(vehicle) || "PPU no informada",
        status: active ? "ACTIVO" : "INACTIVO",
        statusClass: active ? "active" : "inactive",
        primary: [vehicle.brand || vehicle.marca, vehicle.model || vehicle.modelo].filter(Boolean).join(" · ") || "Vehículo sin descripción",
        secondary: vehicle.source || vehicle.origin || vehicle.fuente || "Origen no informado"
      });
    });
  }

  if (permission("suspicious_vehicles_read")) {
    state.suspicious.forEach(item => {
      const date = toJsDate(item.updated_at || item.reviewed_at || item.submitted_at);
      if (!date) return;
      const statusMap = {
        pending_review: ["PENDIENTE", "pending"],
        approved: ["APROBADO", "approved"],
        rejected: ["RECHAZADO", "rejected"],
        closed: ["CERRADO", "closed"]
      };
      const [status, statusClass] = statusMap[item.status] || ["NO INFORMADO", "inactive"];
      movements.push({
        date,
        kind: "interest",
        typeLabel: "INTERÉS",
        title: normalizePlate(item.plate || item.observed_plate || "") || "PPU no informada",
        status,
        statusClass,
        primary: item.institution || item.display_source || "Vehículo de interés institucional",
        secondary: item._nationalConsult === true || item.consult_only === true
          ? "Solo consulta"
          : item.submitted_by_name || item.submitted_by_email || "Funcionario no informado"
      });
    });
  }

  if (permission("institutional_requests_read")) {
    state.requests.forEach(request => {
      const date = toJsDate(request.updated_at || request.submitted_at || request.created_at);
      if (!date) return;
      movements.push({
        date,
        kind: "accreditation",
        typeLabel: "ACREDITACIÓN",
        title: request.full_name || request.name || "Solicitud institucional",
        status: "PENDIENTE",
        statusClass: "pending",
        primary: request.institution || "Institución no informada",
        secondary: [request.unit, request.region].filter(Boolean).join(" · ") || "Antecedentes institucionales"
      });
    });
  }

  movements.sort((a, b) => b.date - a.date);
  const visible = movements.slice(0, 10);

  if (!visible.length) {
    container.innerHTML = '<div class="inline-state">No hay movimientos recientes disponibles para esta sesión.</div>';
    return;
  }

  container.replaceChildren(...visible.map(item => {
    const article = document.createElement("article");
    article.className = "movement-item";

    const type = document.createElement("span");
    type.className = `movement-type ${item.kind}`;
    type.textContent = item.typeLabel;

    const body = document.createElement("div");
    body.className = "movement-body";

    const titleLine = document.createElement("div");
    titleLine.className = "movement-title-line";

    const strong = document.createElement("strong");
    strong.textContent = item.title;

    const status = document.createElement("span");
    status.className = `movement-status ${item.statusClass}`;
    status.textContent = item.status;

    titleLine.append(strong, status);

    const primary = document.createElement("p");
    primary.className = "movement-primary";
    primary.textContent = item.primary;

    const secondary = document.createElement("span");
    secondary.className = "movement-secondary";
    secondary.textContent = item.secondary;

    body.append(titleLine, primary, secondary);

    const time = document.createElement("time");
    time.dateTime = item.date.toISOString();

    const dateText = document.createElement("span");
    dateText.className = "movement-date";
    dateText.textContent = new Intl.DateTimeFormat("es-CL", { dateStyle: "medium" }).format(item.date);

    const clockText = document.createElement("span");
    clockText.className = "movement-clock";
    clockText.textContent = new Intl.DateTimeFormat("es-CL", { timeStyle: "short" }).format(item.date);

    time.append(dateText, clockText);
    article.append(type, body, time);
    return article;
  }));
}

/* =========================================================
   BÚSQUEDA RÁPIDA DE PPU
   Solo usa registros ya cargados en la sesión.
   ========================================================= */

$("#headerPlateSearch")?.addEventListener("submit", event => {
  event.preventDefault();
  const plate = normalizePlate($("#headerPlateInput")?.value || "");

  if (plate.length < 5) {
    notice("Ingresa una patente válida.", "error");
    return;
  }

  const vehicle = state.vehicles.find(item => vehiclePlate(item) === plate);
  const suspicious = state.suspicious.find(item => normalizePlate(item.plate || item.observed_plate || "") === plate);

  if (vehicle) {
    showView("vehicles");
    $("#vehicleSearch").value = plate;
    renderVehicles();
    openAnyVehicleDetail(vehicle);
    if (suspicious) notice("La PPU también aparece entre los antecedentes institucionales cargados.");
    return;
  }

  if (suspicious) {
    showView("suspicious");
    $("#suspiciousPlate").value = plate;
    openSuspiciousDetail(suspicious.id);
    return;
  }

  notice("No se encontró la PPU entre los registros actualmente cargados. Usa el buscador del módulo para ampliar la consulta.", "error");
});

/* =========================================================
   VEHÍCULOS
   ========================================================= */

const scopeFilter = selector => {
  const [kind, id] = String($(selector)?.value || "").split(":");
  if (!id || !isSuperadmin(state.profile)) return {};
  return kind === "u" ? { unitId: id } : { institutionId: id };
};

const NATIONAL_ORIGINS = Object.freeze({
  institutional: "Encargo institucional",
  civil: "Encargo civil",
  legacy: "Encargo civil (registro antiguo)",
  suspicious: "Vehículo de interés institucional"
});

// Encargos activos de todo el país, solo para consulta. El servidor ya
// entrega únicamente datos del vehículo.
async function listNationalActive() {
  const response = await callables.listNationalActive({});
  const items = Array.isArray(response.data?.items) ? response.data.items : [];
  return {
    truncated: response.data?.truncated === true,
    items: items.map(item => ({
      ...item,
      source: item.institution || NATIONAL_ORIGINS[item.origin] || "SKANO",
      active: true,
      status: "stolen",
      _nationalConsult: true
    }))
  };
}

// Sospechosos aprobados de todo el país, solo para consulta.
async function listNationalSuspicious() {
  const response = await callables.listNationalActive({ kind: "suspicious" });
  // Una función anterior ignora "kind" y devolvería encargos: no se mezclan.
  if (response.data?.kind !== "suspicious") throw new Error("Consulta nacional de sospechosos no disponible.");
  const items = Array.isArray(response.data?.items) ? response.data.items : [];
  return {
    truncated: response.data?.truncated === true,
    items: items.map(item => ({
      ...item,
      status: "approved",
      submitted_at: item.reported_at,
      _nationalConsult: true
    }))
  };
}

// Lo propio o de la unidad ya viene en la lista gestionable: se muestra esa.
function withoutManaged(national, managedVehicles) {
  const plates = new Set(managedVehicles.map(vehiclePlate));
  return national.filter(item => item.managed !== true || !plates.has(vehiclePlate(item)));
}

const STOLEN_MAX_PAGES = 10;
const CIVIL_MAX = 2000;

// Recorre las páginas del servidor (antes solo se veían las 50 primeras).
async function listAllInstitutionalStolen() {
  const items = [];
  let cursor = null;
  for (let page = 0; page < STOLEN_MAX_PAGES; page += 1) {
    const response = await callables.listInstitutionalStolen({
      pageSize: 50,
      status: "all",
      ...scopeFilter("#vehicleUnitFilter"),
      ...(cursor ? { cursor } : {})
    });
    items.push(...(response.data?.items || []));
    cursor = response.data?.nextCursor || null;
    if (!cursor) break;
  }
  const note = $("#vehiclesScopeNote");
  if (note) {
    note.hidden = !cursor;
    note.textContent = cursor
      ? `Se muestran los ${items.length} registros institucionales más recientes.`
      : "";
  }
  return { data: { items } };
}

async function loadVehicles() {

  if (!permission("vehicles_read")) {
    state.vehicles = [];
    state.institutionalStolen = [];
    $("#vehiclesLoading").hidden = false;
    $("#vehiclesLoading").textContent = "No tienes permiso para consultar vehículos.";
    refreshVehicleMetrics();
    return;
  }

  $("#vehiclesLoading").hidden = false;
  $("#vehiclesLoading").textContent = "Cargando vehículos…";

  // Si se recarga antes de terminar, solo la última carga informa su estado.
  const loadId = (state.vehiclesLoadId || 0) + 1;
  state.vehiclesLoadId = loadId;
  state.vehiclesLoading = true;
  state.vehiclesIncomplete = false;

  try {
    // Carga progresiva: cada fuente se muestra apenas llega (la lista de
    // encargos institucionales depende de una Cloud Function más lenta).
    let civilVehicles = [];
    let institutionalVehicles = [];
    let nationalVehicles = [];
    let civilTruncated = false;
    let nationalTruncated = false;
    const national = canConsultNational(state.profile);
    const nationalNote = $("#vehiclesNationalNote");
    if (nationalNote) nationalNote.hidden = true;
    const applyVehicles = () => {
      if (state.vehiclesLoadId !== loadId) return;
      state.vehicles = [...civilVehicles, ...institutionalVehicles, ...withoutManaged(nationalVehicles, institutionalVehicles)];
      refreshVehicleMetrics();
      renderVehicles();
      renderRecentMovements();
    };

    const civilTask = state.profile?.is_institutional === true || scopeFilter("#vehicleUnitFilter").unitId || scopeFilter("#vehicleUnitFilter").institutionId
      ? Promise.resolve()
      : getDocs(query(collection(db, "stolen_vehicles"), limit(CIVIL_MAX))).then(snapshot => {
          civilTruncated = snapshot.docs.length >= CIVIL_MAX;
          civilVehicles = snapshot.docs.map(item => ({
            id: item.id,
            ...item.data(),
            _skanoVehicleSource: "stolen_vehicles"
          }));
          applyVehicles();
        });

    const institutionalTask = listAllInstitutionalStolen().then(result => {
      const institutionalItems = Array.isArray(result?.data?.items) ? result.data.items : [];
      state.institutionalStolen = institutionalItems;
      institutionalVehicles = institutionalItems.map(item => ({
        ...item,
        _skanoVehicleSource: "institutional_vehicle_submissions",
        _institutionalStolen: true
      }));
      applyVehicles();
    });

    const nationalTask = !national ? Promise.resolve() : listNationalActive().then(result => {
      nationalVehicles = result.items;
      nationalTruncated = result.truncated;
      applyVehicles();
      if (nationalNote) {
        nationalNote.hidden = false;
        nationalNote.textContent = `Vista nacional: ${result.items.length} encargos activos en SKANO. Los que no ingresaste son solo de consulta.` +
          (result.truncated ? " Hay más registros de los que se pueden mostrar: la lista está incompleta." : "");
      }
    });

    const [civilResult, institutionalResult, nationalResult] =
      await Promise.allSettled([civilTask, institutionalTask, nationalTask]);

    if (state.vehiclesLoadId !== loadId) return;
    state.vehiclesLoading = false;
    state.vehiclesIncomplete = civilTruncated || nationalTruncated ||
      [civilResult, institutionalResult, nationalResult].some(result => result.status === "rejected");

    if (nationalResult.status === "rejected") {
      technicalError("vehicles-national-read", nationalResult.reason);
      if (nationalNote) {
        nationalNote.hidden = false;
        nationalNote.textContent = "No fue posible cargar los encargos nacionales: la lista está incompleta. Usa ↻ para reintentar.";
      }
    }

    if (civilResult.status === "rejected") {
      technicalError("vehicles-civil-read", civilResult.reason);
    }
    if (institutionalResult.status === "rejected") {
      technicalError("vehicles-institutional-read", institutionalResult.reason);
    }

    applyVehicles();

    if (
      institutionalResult.status === "rejected" &&
      (civilResult.status === "rejected" || (national && nationalResult.status === "rejected"))
    ) {
      throw new Error("No fue posible cargar ninguna fuente de vehículos.");
    }
  } catch (error) {
    technicalError("vehicles-read", error);
    $("#vehiclesLoading").hidden = false;
    $("#vehiclesLoading").textContent = "No fue posible cargar los vehículos.";
  }
}


/* =========================================================
   ESCAPE HTML
   ========================================================= */

const escapeHtml =
  value =>
    String(
      value ?? ""
    ).replace(
      /[&<>'"]/g,
      char =>
        ({
          "&":
            "&amp;",

          "<":
            "&lt;",

          ">":
            "&gt;",

          "'":
            "&#39;",

          '"':
            "&quot;"
        })[char]
    );


/* =========================================================
   RENDER VEHÍCULOS
   ========================================================= */

const institutionalStolenStatusLabel = value => ({
  pending_review: "PENDIENTE",
  approved: "APROBADO",
  rejected: "RECHAZADO",
  closed: "CERRADO"
})[value] || "NO INFORMADO";

function vehicleStatusPresentation(vehicle) {
  if (vehicle?._institutionalStolen === true) {
    const status = vehicle.status || "";
    return {
      label: institutionalStolenStatusLabel(status),
      className:
        status === "approved"
          ? "on"
          : status === "pending_review"
            ? "pending"
            : "off"
    };
  }

  const active = vehicleIsActive(vehicle);
  return {
    label: active ? "ACTIVO" : "INACTIVO",
    className: active ? "on" : "off"
  };
}

// Unidad y funcionario que ingresó el registro.
function originDetailHtml(item) {
  const unit = [item.unit_name, item.unit_commune].filter(Boolean).join(", ");
  const person = item.unit_name || item._institutionalStolen === true
    ? [item.submitted_by_rank, item.submitted_by_name].filter(Boolean).join(" ")
    : "";
  return [unit, person].filter(Boolean).map(text => `<small>${escapeHtml(text)}</small>`).join("");
}

const VEHICLE_ROWS_MAX = 1000;

function emptyVehiclesMessage(filter) {
  if (state.vehiclesIncomplete === true) {
    return "No se encontró entre los vehículos cargados, pero la lista está incompleta. Usa ↻ para reintentar.";
  }
  if (filter === "inactive" && canConsultNational(state.profile)) {
    return "No hay inactivos con estos filtros. La vista nacional solo incluye encargos activos.";
  }
  return "No hay vehículos para los filtros seleccionados.";
}

function renderVehicles() {
  const term = $("#vehicleSearch").value;
  const filter = $("#vehicleFilter").value;
  const typeFilter = $("#vehicleTypeFilter")?.value || "all";

  const rows = state.vehicles.filter(vehicle => {
    if (!matchesVehicleType(vehicle, typeFilter)) return false;
    const matchesTerm = matchesVehicleSearch(vehicle, term);
    const isActive = vehicleIsActive(vehicle);

    const matchesFilter =
      filter === "all" ||
      (filter === "active"
        ? isActive
        : !isActive);

    return matchesTerm && matchesFilter;
  });

  // Sin resultados mientras una fuente sigue cargando no es "no hay vehículos".
  const stillLoading = rows.length === 0 && state.vehiclesLoading === true;
  $("#vehiclesLoading").hidden = !stillLoading;
  if (stillLoading) $("#vehiclesLoading").textContent = "Buscando… todavía se están cargando vehículos.";
  $("#vehiclesEmpty").hidden = rows.length > 0 || stillLoading;
  $("#vehiclesEmpty").textContent = emptyVehiclesMessage(filter);

  const body = $("#vehiclesTable tbody");
  // Con miles de encargos, dibujar todas las filas congela la página.
  const rowsNote = $("#vehiclesRowsNote");
  if (rowsNote) {
    rowsNote.hidden = rows.length <= VEHICLE_ROWS_MAX;
    rowsNote.textContent = `Se muestran ${VEHICLE_ROWS_MAX} de ${rows.length} vehículos. Escribe la patente para encontrar los demás.`;
  }
  body.replaceChildren(...rows.slice(0, VEHICLE_ROWS_MAX).map(vehicle => {
    const tr = document.createElement("tr");
    const plate = vehiclePlate(vehicle);
    const active = vehicleIsActive(vehicle);
    const statusView = vehicleStatusPresentation(vehicle);
    const brand = vehicle.brand || vehicle.marca || "No informado";
    const model = vehicle.model || vehicle.modelo || "No informado";
    const year = vehicle.year || vehicle.ano || "No informado";
    const color = vehicle.color || "No informado";
    const type = vehicleTypeText(vehicle) || "No informado";
    const source =
      vehicle._institutionalStolen === true
        ? (vehicle.institution || vehicle.display_source || "INSTITUCIONAL")
        : (vehicle.source || vehicle.origin || vehicle.fuente || "No informado");

    tr.innerHTML = `
      <td data-label="PPU"><b class="plate">${escapeHtml(plate || "No informado")}</b></td>
      <td data-label="Vehículo"><b>${escapeHtml(brand)}</b><small>${escapeHtml(model)}</small></td>
      <td data-label="Año">${escapeHtml(year)}</td>
      <td data-label="Color">${escapeHtml(color)}</td>
      <td data-label="Tipo">${escapeHtml(type)}</td>
      <td data-label="Estado"><span class="pill ${statusView.className}">${escapeHtml(statusView.label)}</span></td>
      <td data-label="Ingreso">${escapeHtml(safeDate(vehicle.created_at || vehicle.reported_at || vehicle.submitted_at))}</td>
      <td data-label="Actualización">${escapeHtml(safeDate(vehicle.updated_at || vehicle.reviewed_at || vehicle.recovered_at || vehicle.closed_at))}</td>
      <td data-label="Origen">${escapeHtml(source)}${originDetailHtml(vehicle)}</td>
      <td data-label="Acción"><div class="action-stack"></div></td>
    `;

    const actions = $(".action-stack", tr);

    const detailButton = document.createElement("button");
    detailButton.type = "button";
    detailButton.className = "text-button view-file";
    detailButton.textContent = vehicle._nationalConsult === true || vehicle.consult_only === true
      ? "CONSULTAR"
      : "VER EXPEDIENTE";
    detailButton.addEventListener("click", () => openAnyVehicleDetail(vehicle));
    actions.append(detailButton);

    if (
      vehicle._institutionalStolen !== true &&
      vehicle._nationalConsult !== true &&
      active &&
      permission("vehicles_deactivate")
    ) {
      const deactivateButton = document.createElement("button");
      deactivateButton.type = "button";
      deactivateButton.className = "text-button danger-text";
      deactivateButton.textContent = "DAR DE BAJA";
      deactivateButton.addEventListener("click", () => openDeactivate(vehicle));
      actions.append(deactivateButton);
    }

    return tr;
  }));
}

function firstPresent(item, keys) {
  for (const key of keys) {
    const value = item?.[key];
    if (value !== undefined && value !== null && String(value).trim() !== "") return value;
  }
  return null;
}

function vehicleDetailValue(item, keys, { date = false } = {}) {
  const value = firstPresent(item, keys);
  if (value == null) return "No informado";
  return date ? (safeDate(value) === "—" ? "No informado" : safeDate(value)) : String(value);
}

function renderVehicleDetailSections(vehicle) {
  const sections = [
    ["Identificación", [
      ["PPU", vehiclePlate(vehicle) || "No informado"],
      ["Marca", vehicleDetailValue(vehicle, ["brand", "marca"])],
      ["Modelo", vehicleDetailValue(vehicle, ["model", "modelo"])],
      ["Año", vehicleDetailValue(vehicle, ["year", "ano"])],
      ["Color", vehicleDetailValue(vehicle, ["color"])],
      ["Tipo", vehicleDetailValue(vehicle, ["type", "tipo"])]
    ]],
    ["Identificadores", [
      ["VIN", vehicleDetailValue(vehicle, ["vin", "VIN", "vehicle_vin"])],
      ["Número de chasis", vehicleDetailValue(vehicle, ["chassis_number", "chassisNumber", "chassis"])],
      ["Número de motor", vehicleDetailValue(vehicle, ["engine_number", "engineNumber", "motor_number", "motorNumber"])]
    ]],
    ["Situación", [
      ["Estado", vehicleIsActive(vehicle) ? "Activo" : "Inactivo / cerrado"],
      ["Estado registrado", vehicleDetailValue(vehicle, ["status"])],
      ["Motivo / antecedente", vehicleDetailValue(vehicle, ["encargo_reason", "reason", "theft_reason", "case_reason", "observations", "notes"])],
      ["Ingreso", vehicleDetailValue(vehicle, ["created_at", "reported_at"], { date: true })],
      ["Recuperación / cierre", vehicleDetailValue(vehicle, ["recovered_at", "closed_at", "deactivated_at"], { date: true })],
      ["Motivo de baja", vehicleDetailValue(vehicle, ["deactivation_reason", "closed_reason", "inactive_reason", "recovered_to"])]
    ]],
    ["Origen", [
      ["Fuente", vehicleDetailValue(vehicle, ["source", "origin", "fuente"])],
      ["Propietario / responsable", vehicleDetailValue(vehicle, ["owner_name", "owner_email", "owner_uid"])],
      ["Creado por", vehicleDetailValue(vehicle, ["created_by_name", "created_by_email", "created_by", "created_by_uid"])]]
    ],
    ["Trazabilidad", [
      ["Última actualización", vehicleDetailValue(vehicle, ["updated_at"], { date: true })],
      ["Desactivado por", vehicleDetailValue(vehicle, ["deactivated_by_name", "deactivated_by_email", "deactivated_by", "closed_by"])],
      ["Último reporte", vehicleDetailValue(vehicle, ["last_report_id"])],
      ["Última comisaría / destino", vehicleDetailValue(vehicle, ["last_known_police_destination", "recovered_to"])]]
    ]
  ];

  return sections.map(([title, fields]) => `
    <section>
      <h3>${escapeHtml(title)}</h3>
      <dl>${fields.map(([label, value]) => `
        <div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>
      `).join("")}</dl>
    </section>
  `).join("");
}

// Registro ajeno: solo datos del vehículo.
function consultDetailHtml(item) {
  const origin = [item.institution, item.unit_name, item.unit_commune].filter(Boolean).join(" · ") ||
    NATIONAL_ORIGINS[item.origin] || "No informado";
  const fields = [
    ["PPU", vehiclePlate(item) || "No informado"],
    ["Marca", vehicleDetailValue(item, ["brand"])],
    ["Modelo", vehicleDetailValue(item, ["model"])],
    ["Año", vehicleDetailValue(item, ["year"])],
    ["Color", vehicleDetailValue(item, ["color"])],
    ["Tipo", vehicleTypeText(item) || "No informado"],
    ["Origen", origin],
    ["Fecha de ingreso", vehicleDetailValue(item, ["submitted_at", "reported_at"], { date: true })]
  ];
  return `<section>
    <h3>Datos del vehículo</h3>
    <dl>${fields.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>
    <p class="form-note">Registro de solo consulta. Para más antecedentes, contacta a Operaciones SKANO.</p>
  </section>`;
}

function openNationalDetail(vehicle) {
  state.selectedVehicle = null;
  $("#vehicleDetailTitle").textContent = vehiclePlate(vehicle) || "Vehículo con encargo";
  $("#vehicleDetailStatus").className = "pill on";
  $("#vehicleDetailStatus").textContent = "ACTIVO";
  $("#vehicleDetailContent").innerHTML = consultDetailHtml(vehicle);
  $("#vehicleDetailDeactivate").hidden = true;
  if (!$("#vehicleDetailDialog").open) $("#vehicleDetailDialog").showModal();
}

function openAnyVehicleDetail(vehicle) {
  if (vehicle?._nationalConsult === true) return openNationalDetail(vehicle);
  if (vehicle?._institutionalStolen === true) return openInstitutionalStolenDetail(vehicle.id);
  return openVehicleDetail(vehicle);
}

function institutionalStolenDetailHtml(item) {
  const sections = [
    ["Identificación", [
      ["PPU", vehiclePlate(item) || "No informado"],
      ["Marca", vehicleDetailValue(item, ["brand", "marca"])],
      ["Modelo", vehicleDetailValue(item, ["model", "modelo"])],
      ["Año", vehicleDetailValue(item, ["year", "ano"])],
      ["Color", vehicleDetailValue(item, ["color"])],
      ["Tipo", vehicleDetailValue(item, ["type", "tipo"])]
    ]],
    ["Antecedente institucional", [
      ["Estado", institutionalStolenStatusLabel(item.status)],
      ["Institución", vehicleDetailValue(item, ["institution"])],
      ["Unidad", vehicleDetailValue(item, ["unit_name"])],
      ["Ciudad de la unidad", vehicleDetailValue(item, ["unit_commune"])],
      ["Grado", vehicleDetailValue(item, ["submitted_by_rank"])],
      ["Funcionario", vehicleDetailValue(item, ["submitted_by_name"])],
      ["Correo", vehicleDetailValue(item, ["submitted_by_email"])],
      ["Referencia institucional", vehicleDetailValue(item, ["institutional_reference"])],
      ["Observaciones", vehicleDetailValue(item, ["observations"])],
      ["Fecha de ingreso", vehicleDetailValue(item, ["submitted_at"], { date: true })],
      ["Publicación", item.publication_mode === "direct" ? "Directa por la unidad" : "Con revisión de SKANO"],
      ["Fecha de revisión", vehicleDetailValue(item, ["reviewed_at"], { date: true })],
      ["Motivo de rechazo", vehicleDetailValue(item, ["rejection_reason"])],
      ["Motivo de baja", vehicleDetailValue(item, ["closed_reason"])]
    ]],
    ["Identificadores", [
      ["VIN", vehicleDetailValue(item, ["vin"])],
      ["Número de chasis", vehicleDetailValue(item, ["chassis_number"])],
      ["Número de motor", vehicleDetailValue(item, ["engine_number"])]
    ]]
  ];

  return sections.map(([title, fields]) => `
    <section>
      <h3>${escapeHtml(title)}</h3>
      <dl>${fields.map(([label, value]) => `
        <div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>
      `).join("")}</dl>
    </section>
  `).join("");
}

async function openInstitutionalStolenDetail(id) {
  state.selectedVehicle = null;
  $("#vehicleDetailTitle").textContent = "Cargando expediente…";
  $("#vehicleDetailStatus").className = "pill pending";
  $("#vehicleDetailStatus").textContent = "CARGANDO";
  $("#vehicleDetailContent").innerHTML =
    '<div class="inline-state">Cargando antecedente institucional…</div>';
  $("#vehicleDetailDeactivate").hidden = true;
  // Al recargar el expediente después de una acción el diálogo ya está
  // abierto: volver a llamar showModal() lanzaba InvalidStateError.
  if (!$("#vehicleDetailDialog").open) $("#vehicleDetailDialog").showModal();

  try {
    const response = await callables.getInstitutionalStolen({ id });
    const item = response.data?.submission;

    if (!item) {
      throw new Error("Expediente institucional no disponible.");
    }

    item._skanoVehicleSource = "institutional_vehicle_submissions";
    item._institutionalStolen = true;
    state.selectedVehicle = item;

    const statusView = vehicleStatusPresentation(item);
    $("#vehicleDetailTitle").textContent =
      vehiclePlate(item) || "Vehículo con encargo institucional";
    $("#vehicleDetailStatus").className = `pill ${statusView.className}`;
    $("#vehicleDetailStatus").textContent = statusView.label;
    if (item.consult_only === true) {
      $("#vehicleDetailContent").innerHTML = consultDetailHtml(item);
      return;
    }
    $("#vehicleDetailContent").innerHTML = institutionalStolenDetailHtml(item);

    renderInstitutionalManagement({
      item,
      kind: "stolen",
      container: $("#vehicleDetailContent"),
      profile: state.profile,
      uid: state.user?.uid,
      callables,
      cleanError,
      onChanged: async () => {
        await loadVehicles();
        await openInstitutionalStolenDetail(item.id);
      }
    });
    renderUnitEvidence({
      paths: validatedEvidencePaths(item),
      container: $("#vehicleDetailContent"),
      loadBlob: path => loadEvidenceBlob(item.id, path)
    });
    renderRecordHistory({ id: item.id, container: $("#vehicleDetailContent"), callables });

    if (
      item.status === "pending_review" &&
      state.profile?.is_institutional !== true &&
      permission("vehicles_create")
    ) {
      const actionSection = document.createElement("section");
      actionSection.innerHTML = `
        <h3>Revisión de Operaciones</h3>
        <div class="action-stack">
          <button type="button" class="primary" data-stolen-action="approve">APROBAR ENCARGO</button>
          <button type="button" class="danger" data-stolen-action="reject">RECHAZAR</button>
        </div>
        <p class="form-message" data-stolen-message></p>
      `;

      $("#vehicleDetailContent").append(actionSection);

      $("[data-stolen-action='approve']", actionSection)
        ?.addEventListener("click", () => performInstitutionalStolenReview("approve", item));

      $("[data-stolen-action='reject']", actionSection)
        ?.addEventListener("click", () => performInstitutionalStolenReview("reject", item));
    }
  } catch (error) {
    technicalError("institutional-stolen-detail", error);
    $("#vehicleDetailContent").textContent =
      cleanError(error, "No fue posible abrir el expediente institucional.");
  }
}

async function performInstitutionalStolenReview(action, item) {
  const message = $("[data-stolen-message]", $("#vehicleDetailContent"));
  const approveButton =
    $("[data-stolen-action='approve']", $("#vehicleDetailContent"));
  const rejectButton =
    $("[data-stolen-action='reject']", $("#vehicleDetailContent"));

  let reason = null;

  if (action === "reject") {
    reason = window.prompt(
      "Indica el motivo del rechazo del encargo institucional:"
    );

    if (reason == null) return;

    reason = reason.trim();

    if (!reason) {
      if (message) message.textContent = "Debes indicar un motivo de rechazo.";
      return;
    }
  }

  setBusy(
    action === "approve" ? approveButton : rejectButton,
    true,
    action === "approve" ? "APROBANDO…" : "RECHAZANDO…"
  );

  if (approveButton) approveButton.disabled = true;
  if (rejectButton) rejectButton.disabled = true;
  if (message) message.textContent = "";

  try {
    const callable =
      action === "approve"
        ? callables.approveInstitutionalStolen
        : callables.rejectInstitutionalStolen;

    const response = await callable({
      id: item.id,
      ...(reason ? { reason } : {})
    });

    if (!response.data?.ok) {
      throw new Error("Respuesta inesperada");
    }

    $("#vehicleDetailDialog").close();
    state.selectedVehicle = null;

    notice(
      action === "approve"
        ? `Encargo ${vehiclePlate(item)} aprobado correctamente.`
        : `Encargo ${vehiclePlate(item)} rechazado; se conserva su trazabilidad.`
    );

    await loadVehicles();
  } catch (error) {
    technicalError(`institutional-stolen-${action}`, error);
    if (message) {
      message.textContent = cleanError(
        error,
        action === "approve"
          ? "No fue posible aprobar el encargo."
          : "No fue posible rechazar el encargo."
      );
    }
  } finally {
    setBusy(action === "approve" ? approveButton : rejectButton, false);
    if (approveButton) approveButton.disabled = false;
    if (rejectButton) rejectButton.disabled = false;
  }
}

function openVehicleDetail(vehicle) {
  state.selectedVehicle = vehicle;
  const active = vehicleIsActive(vehicle);
  $("#vehicleDetailTitle").textContent = vehiclePlate(vehicle) || "Vehículo con encargo";
  $("#vehicleDetailStatus").className = `pill ${active ? "on" : "off"}`;
  $("#vehicleDetailStatus").textContent = active ? "ACTIVO" : "INACTIVO";
  $("#vehicleDetailContent").innerHTML = renderVehicleDetailSections(vehicle);
  $("#vehicleDetailDeactivate").hidden = !active || !permission("vehicles_deactivate");
  $("#vehicleDetailDialog").showModal();
}

$("[data-close-vehicle-detail]")?.addEventListener("click", () => $("#vehicleDetailDialog").close());
$("#vehicleDetailDeactivate")?.addEventListener("click", () => {
  const vehicle = state.selectedVehicle;
  $("#vehicleDetailDialog").close();
  if (vehicle) openDeactivate(vehicle);
});


/* =========================================================
   FILTROS VEHÍCULOS
   ========================================================= */

$("#vehicleSearch").addEventListener(
  "input",
  renderVehicles
);


$("#vehicleFilter").addEventListener(
  "change",
  renderVehicles
);


$("#refreshVehicles").addEventListener(
  "click",
  loadVehicles
);


/* =========================================================
   CREAR VEHÍCULO
   ========================================================= */

const vehicleDialog =
  $("#vehicleDialog");


$$(
  "[data-open-create]"
).forEach(
  button => {

    button.addEventListener(
      "click",
      () => {

        if (
          !permission(
            "vehicles_create"
          )
        ) {

          notice(
            "Permiso insuficiente.",
            "error"
          );

          return;

        }


        $("#vehicleForm").reset();


        $("#vehicleFormMessage").textContent =
          "";


        vehicleDialog.showModal();

      }
    );

  }
);


/* =========================================================
   FORMULARIO CREAR VEHÍCULO
   ========================================================= */

// Funcionarios del portal: las fotos pasan por el servidor, que valida su
// permiso y unidad (no tienen acceso directo al almacenamiento).
async function uploadPortalEvidence(submissionId, reportType, blobs) {
  const paths = [];
  for (let index = 0; index < blobs.length; index += 1) {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blobs[index]);
    });
    const response = await callables.portalEvidence({
      action: "upload",
      submissionId,
      report_type: reportType,
      index: index + 1,
      data: dataUrl.slice(dataUrl.indexOf(",") + 1)
    });
    paths.push(response.data.path);
  }
  return { paths, primaryPath: paths[0] || "", count: paths.length };
}

async function uploadStolenEvidence(submissionId, files) {
  if (!state.user?.uid) {
    throw new Error("Debes iniciar sesión.");
  }

  if (files.length > 3) {
    throw new Error("Máximo 3 fotografías.");
  }

  const blobs = await Promise.all(
    files.map(file => compressEvidenceToJpeg(file))
  );

  if (state.profile?.is_portal_officer === true) {
    return uploadPortalEvidence(submissionId, "stolen_vehicle", blobs);
  }

  const paths = [];

  for (let index = 0; index < blobs.length; index += 1) {
    const path =
      `institutional_vehicle_submissions/${state.user.uid}/${submissionId}/evidence/photo_${index + 1}.jpg`;

    await uploadBytes(
      storageRef(storage, path),
      blobs[index],
      {
        contentType: "image/jpeg",
        customMetadata: {
          uploader_uid: state.user.uid,
          submission_id: submissionId,
          report_type: "stolen_vehicle"
        }
      }
    );

    paths.push(path);
  }

  return {
    paths,
    primaryPath: paths[0] || "",
    count: paths.length
  };
}
$("#vehicleForm").addEventListener(
  "submit",
  async event => {

    event.preventDefault();


    if (
      !permission(
        "vehicles_create"
      )
    ) {

      notice(
        "Tu permiso para crear vehículos ya no está disponible.",
        "error"
      );

      return;

    }


    const button =
      $("#createVehicleButton");


    const data =
      new FormData(
        event.currentTarget
      );


    const plate =
      normalizePlate(
        data.get(
          "plate"
        )
      );


    if (
      plate.length <
      5
    ) {

      $("#vehicleFormMessage").textContent =
        "Ingresa una patente válida.";

      return;

    }


    const value = name => String(data.get(name) || "").trim();

    const vehicle = {
      plate,
      brand: value("brand"),
      model: value("model"),
      year: value("year") ? Number(value("year")) : null,
      color: value("color"),
      vehicle_type: value("vehicle_type"),
      type: value("type"),
      vin: value("vin"),
      chassis_number: value("chassis_number"),
      engine_number: value("engine_number"),
      vehicle_characteristics: value("vehicle_characteristics"),
      region: value("region"),
      commune: value("commune"),
      observation_place: value("observation_place"),
      institutional_reference: value("institutional_reference"),
      observations: value("observations"),
      theft_reported_at: value("theft_reported_at") ? new Date(value("theft_reported_at")).toISOString() : null
    };

    // Mismos requisitos que el formulario de vehículos sospechosos:
    // PPU, tipo, marca, modelo y declaración. Año y ubicación opcionales.
    if (!vehicle.brand || !vehicle.model) {
      $("#vehicleFormMessage").textContent =
        "Marca y modelo son obligatorios.";
      return;
    }

    if (
      vehicle.year !== null &&
      (!Number.isInteger(vehicle.year) || vehicle.year < 1900 || vehicle.year > 2100)
    ) {
      $("#vehicleFormMessage").textContent = "El año informado no es válido.";
      return;
    }

    if (!vehicle.vehicle_type) {
      $("#vehicleFormMessage").textContent = "Selecciona el tipo de vehículo.";
      return;
    }

    // Patente fuera del formato habitual: no se rechaza, se pide confirmar.
    const stolenPlateProblem = plateValidationMessage(plate, vehicle.vehicle_type);
    const stolenPlateConfirmed = Boolean(data.get("plate_format_confirmed"));
    if (stolenPlateProblem && !stolenPlateConfirmed) {
      $("#vehiclePlateConfirm").hidden = false;
      $("#vehicleFormMessage").textContent = stolenPlateProblem;
      return;
    }

    if (!data.get("responsibility_accepted")) {
      $("#vehicleFormMessage").textContent =
        "Debes aceptar la declaración de responsabilidad.";
      return;
    }

    const evidenceFiles = [
      ...(document.getElementById("vehicleEvidenceFiles")?.files || [])
    ];

    if (evidenceFiles.length > 3) {
      $("#vehicleFormMessage").textContent =
        "Puedes adjuntar un máximo de 3 fotografías.";
      return;
    }



    setBusy(
      button,
      true,
      "REGISTRANDO…"
    );


    try {

      const submissionId = doc(
        collection(db, "institutional_vehicle_submissions")
      ).id;

      const evidence = await uploadStolenEvidence(
        submissionId,
        evidenceFiles
      );

      const result = await callables.createInstitutionalStolen({
        submissionId,
        vehicle,
        evidence,
        responsibility_accepted: true,
        form_version: 2,
        plate_format_confirmed: Boolean(stolenPlateProblem && stolenPlateConfirmed)
      });



      if (
        !result.data?.ok
      ) {

        throw new Error(
          "Respuesta inesperada"
        );

      }


      vehicleDialog.close();


      notice(
        result.data.published === true
          ? `Encargo ${plate} publicado. Ya está activo.`
          : `Encargo ${plate} enviado a revisión de Operaciones SKANO.`
      );


await loadVehicles();

    } catch (error) {

      technicalError(
        "vehicle-create",
        error
      );


      $("#vehicleFormMessage").textContent =
        cleanError(
          error,
          "No fue posible crear el vehículo."
        );

    } finally {

      setBusy(
        button,
        false
      );

    }
  }
);


/* =========================================================
   DAR DE BAJA VEHÍCULO
   ========================================================= */

function openDeactivate(
  vehicle
) {

  if (vehicle?._institutionalStolen === true) {
    notice(
      "Los encargos institucionales se gestionan mediante su flujo de revisión.",
      "error"
    );
    return;
  }

  if (
    !permission(
      "vehicles_deactivate"
    )
  ) {

    notice(
      "Permiso insuficiente.",
      "error"
    );

    return;

  }


  state.selectedVehicle =
    vehicle;


  $("#deactivatePlate").textContent =
    normalizePlate(

      vehicle.plate ||

      vehicle.plate_normalized ||

      vehicle.id

    );


  $("#deactivateForm").reset();


  $("#otherReasonLabel").hidden =
    true;


  $("#deactivateMessage").textContent =
    "";


  $("#deactivateDialog").showModal();
}


/* =========================================================
   MOTIVO DAR DE BAJA
   ========================================================= */

$("#reasonPreset").addEventListener(
  "change",
  event => {

    $("#otherReasonLabel").hidden =

      event.target.value !==
      "Otro";

  }
);


/* =========================================================
   FORM DAR DE BAJA
   ========================================================= */

$("#deactivateForm").addEventListener(
  "submit",
  async event => {

    event.preventDefault();


    if (
      !permission(
        "vehicles_deactivate"
      )
    ) {

      notice(
        "Tu permiso para dar de baja vehículos ya no está disponible.",
        "error"
      );

      return;

    }


    if (
      !state.selectedVehicle
    ) {

      $("#deactivateMessage").textContent =
        "No hay un vehículo seleccionado.";

      return;

    }


    const preset =
      $("#reasonPreset")
        .value;


    const reason =

      preset ===
        "Otro"

        ? $("#otherReason")
            .value
            .trim()

        : preset;


    if (!reason) {

      $("#deactivateMessage").textContent =
        "Debes indicar un motivo.";

      return;

    }


    const button =
      $("#deactivateButton");


    setBusy(
      button,
      true,
      "DANDO DE BAJA…"
    );


    try {

      const result =
        await callables
          .deactivateVehicle({

            id:
              state
                .selectedVehicle
                .id,

            reason

          });


      if (
        !result.data?.ok
      ) {

        throw new Error(
          "Respuesta inesperada"
        );

      }


      $("#deactivateDialog").close();


      state.selectedVehicle =
        null;


      notice(
        "Vehículo dado de baja correctamente."
      );


      await loadVehicles();

    } catch (error) {

      technicalError(
        "vehicle-deactivate",
        error
      );


      $("#deactivateMessage").textContent =
        cleanError(
          error,
          "No fue posible dar de baja el vehículo."
        );

    } finally {

      setBusy(
        button,
        false
      );

    }
  }
);


/* =========================================================
   SOLICITUDES INSTITUCIONALES
   ========================================================= */

async function loadRequests() {

  if (
    !permission(
      "institutional_requests_read"
    )
  ) {

    return;

  }


  $("#requestsLoading").hidden =
    false;


  $("#requestsLoading").textContent =
    "Cargando solicitudes…";


  try {

    const snap =
      await getDocs(
        query(

          collection(
            db,
            "institutional_requests"
          ),

          where(
            "status",
            "==",
            "pending"
          ),

          limit(
            100
          )

        )
      );


    state.requests =
      snap.docs.map(
        item => ({

          id:
            item.id,

          ...item.data()

        })
      );


    $("#pendingRequestsCount").textContent =
      String(
        state.requests.length
      );


    renderRequests();
    renderRecentMovements();

  } catch (error) {

    technicalError(
      "requests-read",
      error
    );


    $("#requestsLoading").hidden =
      false;


    $("#requestsLoading").textContent =
      "No fue posible cargar las acreditaciones.";

  }
}


/* =========================================================
   RENDER ACREDITACIONES
   ========================================================= */

function renderRequests() {

  $("#requestsLoading").hidden =
    true;


  $("#requestsEmpty").hidden =
    state.requests.length >
    0;


  $("#requestsGrid").replaceChildren(

    ...state.requests.map(
      request => {

        const card =
          document.createElement(
            "article"
          );


        card.className =
          "request-card";


        card.innerHTML =
          `
            <span class="pill pending">
              PENDIENTE
            </span>


            <h3>

              ${escapeHtml(

                request.full_name ||

                request.name ||

                "Solicitud institucional"

              )}

            </h3>


            <p>

              ${escapeHtml(

                request.institution ||

                "Institución no informada"

              )}

            </p>


            <dl>

              <div>

                <dt>
                  Región
                </dt>

                <dd>

                  ${escapeHtml(
                    request.region ||
                    "—"
                  )}

                </dd>

              </div>


              <div>

                <dt>
                  Unidad
                </dt>

                <dd>

                  ${escapeHtml(
                    request.unit ||
                    "—"
                  )}

                </dd>

              </div>


              <div>

                <dt>
                  Fecha
                </dt>

                <dd>

                  ${safeDate(

                    request.submitted_at ||

                    request.created_at

                  )}

                </dd>

              </div>

            </dl>


            <button class="secondary">
              REVISAR SOLICITUD
            </button>
          `;


        $("button", card)
          .addEventListener(
            "click",
            () => {

              openRequest(
                request
              );

            }
          );


        return card;

      }
    )

  );
}


/* =========================================================
   ACTUALIZAR ACREDITACIONES
   ========================================================= */

$("#refreshRequests").addEventListener(
  "click",
  loadRequests
);


/* =========================================================
   ABRIR SOLICITUD
   ========================================================= */

function openRequest(
  request
) {

  state.selectedRequest =
    request;


  $("#requestName").textContent =

    request.full_name ||

    request.name ||

    "Solicitud institucional";


  const fields = [

    [
      "Correo",
      request.email
    ],

    [
      "Institución",
      request.institution
    ],

    [
      "Código institucional",
      request.institution_code
    ],

    [
      "Región",
      request.region
    ],

    [
      "Unidad",
      request.unit
    ],

    [
      "Rol solicitado",
      request.requested_role
    ],

    [
      "Fecha",
      safeDate(

        request.submitted_at ||

        request.created_at

      )
    ],

    [
      "Estado",
      request.status
    ]

  ];


  $("#requestDetails").innerHTML =

    fields

      .filter(
        (
          [
            ,
            value
          ]
        ) =>
          value
      )

      .map(
        (
          [
            key,
            value
          ]
        ) =>
          `
            <div>

              <dt>
                ${escapeHtml(
                  key
                )}
              </dt>

              <dd>
                ${escapeHtml(
                  value
                )}
              </dd>

            </div>
          `
      )

      .join(
        ""
      );


  $("#requestMessage").textContent =
    "";


  $("#requestDialog").showModal();
}


/* =========================================================
   CERRAR SOLICITUD
   ========================================================= */

$(
  "[data-close-request]"
)?.addEventListener(
  "click",
  () => {

    $("#requestDialog").close();

  }
);


/* =========================================================
   DECIDIR ACREDITACIÓN
   ========================================================= */

async function decideRequest(decision) {
  if (!permission("institutional_requests_review")) {
    notice("No tienes permiso para procesar acreditaciones.", "error");
    return false;
  }

  if (!state.selectedRequest) {
    notice("No existe una solicitud seleccionada.", "error");
    return false;
  }

  const approve = decision === "approve";
  const button = $("#confirmRequestDecision");
  setBusy(button, true, approve ? "APROBANDO…" : "RECHAZANDO…");
  $("#requestDecisionMessage").textContent = "";

  try {
    const result = await callables.reviewRequest({
      uid: state.selectedRequest.uid || state.selectedRequest.id,
      decision
    });

    if (!result.data?.ok) throw new Error("Respuesta inesperada");

    if ($("#requestDecisionDialog")?.open) $("#requestDecisionDialog").close();
    if ($("#requestDialog")?.open) $("#requestDialog").close();
    state.pendingRequestDecision = null;
    state.selectedRequest = null;

    notice(`Solicitud ${approve ? "aprobada" : "rechazada"} correctamente.`);
    await loadRequests();
    return true;
  } catch (error) {
    technicalError("request-review", error);
    $("#requestDecisionMessage").textContent = cleanError(error, "No fue posible procesar la acreditación.");
    return false;
  } finally {
    setBusy(button, false);
  }
}

function openRequestDecision(decision) {
  if (!permission("institutional_requests_review") || !state.selectedRequest) return;
  state.pendingRequestDecision = decision;
  const approve = decision === "approve";
  $("#requestDecisionTitle").textContent = approve ? "Aprobar acreditación" : "Rechazar acreditación";
  $("#requestDecisionIntro").textContent = approve
    ? "Confirma que revisaste los antecedentes institucionales antes de aprobar esta solicitud."
    : "Confirma el rechazo de esta solicitud institucional. El registro conservará su trazabilidad.";
  $("#confirmRequestDecision").className = approve ? "primary" : "danger";
  $("#confirmRequestDecision").textContent = approve ? "CONFIRMAR APROBACIÓN" : "CONFIRMAR RECHAZO";
  $("#requestDecisionMessage").textContent = "";
  $("#requestDecisionDialog").showModal();
}

function closeRequestDecision() {
  if ($("#requestDecisionDialog")?.open) $("#requestDecisionDialog").close();
  state.pendingRequestDecision = null;
  $("#requestDecisionMessage").textContent = "";
}

$("#approveButton").addEventListener("click", () => openRequestDecision("approve"));
$("#rejectButton").addEventListener("click", () => openRequestDecision("reject"));
$$('[data-close-request-decision]').forEach(button => button.addEventListener("click", closeRequestDecision));
$("#requestDecisionForm")?.addEventListener("submit", async event => {
  event.preventDefault();
  if (!state.pendingRequestDecision) return;
  await decideRequest(state.pendingRequestDecision);
});


/* =========================================================
   EXPORTACIÓN
   ========================================================= */

$("#exportButton").addEventListener(
  "click",
  async () => {

    if (
      !permission(
        "vehicles_export"
      )
    ) {

      notice(
        "Tu permiso para exportar ya no está disponible.",
        "error"
      );

      return;

    }


    const button =
      $("#exportButton");


    setBusy(
      button,
      true,
      "GENERANDO…"
    );


    $("#exportStatus").textContent =
      "";


    try {

      const exportLimit =
        Number(
          $("#exportLimit")
            .value
        );


      const result =
        await callables
          .exportVehicles({

            limit:
              exportLimit

          });


      const vehicles =
        result.data?.vehicles;


      if (
        !result.data?.ok ||

        !Array.isArray(
          vehicles
        )
      ) {

        throw new Error(
          "Formato de exportación inesperado"
        );

      }


      downloadCsv(
        vehicles
      );


      $("#exportStatus").textContent =
        `Exportación generada: ${vehicles.length} registros.`;


      notice(
        "Listado generado correctamente."
      );

    } catch (error) {

      technicalError(
        "vehicles-export",
        error
      );


      $("#exportStatus").textContent =
        cleanError(
          error,
          "No fue posible generar la exportación."
        );

    } finally {

      setBusy(
        button,
        false
      );

    }
  }
);


/* =========================================================
   DESCARGAR CSV
   ========================================================= */

function downloadCsv(
  vehicles
) {

  const columns = [

    "id",

    "plate",

    "brand",

    "model",

    "year",

    "color",

    "status",

    "active",

    "source"

  ];


  // SKANO_CSV_FORMULA_PROTECTION_V1
  const value = item => {
    let raw = item == null
      ? ""
      : typeof item === "object"
        ? JSON.stringify(item)
        : String(item);

    // Impide que Excel interprete valores como formulas.
    if (/^\s*[=+\-@]/u.test(raw)) {
      raw = "'" + raw;
    }

    return `"${raw.replaceAll('"', '""')}"`;
  };
  const csv = [

    columns.join(
      ","
    ),

    ...vehicles.map(
      row =>

        columns.map(
          key =>
            value(
              row[key]
            )
        ).join(
          ","
        )
    )

  ].join(
    "\r\n"
  );


  /*
   * BOM intencional SOLO para CSV,
   * necesario para Excel/acentos.
   */

  const blob =
    new Blob(
      [
        "\ufeff",
        csv
      ],
      {
        type:
          "text/csv;charset=utf-8"
      }
    );


  const url =
    URL.createObjectURL(
      blob
    );


  const anchor =
    document.createElement(
      "a"
    );


  anchor.href =
    url;


  anchor.download =
    `skano-vehiculos-${
      new Date()
        .toISOString()
        .slice(
          0,
          10
        )
    }.csv`;


  document.body.appendChild(
    anchor
  );


  anchor.click();


  anchor.remove();


  URL.revokeObjectURL(
    url
  );
}


/* =========================================================
   REVALIDACIÓN DE SESIÓN
   Volver a la pestaña, recuperar la conexión o el paso del tiempo
   piden una re-verificación al gestor: sin duplicados, con intervalo
   mínimo y sin cerrar sesión por errores temporales.
   ========================================================= */

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) session.revalidate({ reason: "visibility" });
});

window.addEventListener("online", () => {
  session.revalidate({ force: true, reason: "online" });
});

window.addEventListener("offline", () => {
  if (portalLoadedForUid) {
    setSessionBanner(
      "Sin conexión a Internet. Tu sesión sigue abierta; las operaciones se reanudan al volver la conexión.",
      { retry: false }
    );
  }
});

setInterval(() => {
  if (!document.hidden) session.revalidate({ reason: "interval" });
}, 5 * 60 * 1000);

// Un acceso suspendido o revocado por SKANO se detecta en un minuto aunque
// la persona no haga nada (el servidor ya lo rechaza de inmediato).
setInterval(() => {
  if (state.profile?.is_portal_officer === true) session.revalidate({ reason: "portal-officer" });
}, 60 * 1000);

$("#sessionRetry")?.addEventListener("click", () => session.revalidate({ force: true, reason: "manual" }));
$("#loadingRetry")?.addEventListener("click", () => session.revalidate({ force: true, reason: "manual" }));
$("#loadingLogout")?.addEventListener("click", () => {
  session.signOutVoluntary().finally(() => location.replace("/portal-operaciones/"));
});


/* =========================================================
   VEHÍCULOS DE INTERÉS INSTITUCIONAL
   ========================================================= */

const suspiciousStatusLabel = value => ({
  pending_review: "PENDIENTE", approved: "APROBADO", rejected: "RECHAZADO", closed: "DESACTIVADO / CERRADO"
})[value] || "NO INFORMADO";

const informed = value => {
  if (value === true) return "Sí";
  if (value === false) return "No";
  if (Array.isArray(value)) return value.length ? value.join(", ") : "No informado";
  if (value == null || String(value).trim() === "") return "No informado";
  return String(value);
};

const SUSPICIOUS_MAX_PAGES = 20;

async function listManagedSuspicious({ filters, range, typeFilter, cursor, isCurrent }) {
  // Una página puede venir vacía aunque haya coincidencias en la siguiente.
  const found = [];
  for (let page = 0; page < SUSPICIOUS_MAX_PAGES; page += 1) {
    const response = await callables.listSuspicious({ ...filters, cursor });
    if (!isCurrent()) break;
    found.push(...(response.data?.items || []).filter(item => inLocalRange(item, range)));
    cursor = response.data?.nextCursor || null;
    if (!cursor || found.filter(item => matchesVehicleType(item, typeFilter)).length >= 25) break;
  }
  return { found, cursor };
}

function inLocalRange(item, range) {
  if (range.fromMs == null && range.toMs == null) return true;
  const at = toJsDate(item.submitted_at)?.getTime();
  return (range.fromMs == null || at >= range.fromMs) && (range.toMs == null || at <= range.toMs);
}

// Propios y de la unidad (gestionables según permiso) más los nacionales.
function mergeSuspicious(filters, range) {
  const national = withoutManaged(state.suspiciousNational, state.suspiciousOwn).filter(item =>
    ["all", "approved"].includes(filters.status) &&
    (filters.institutionType === "all" || item.institution_type === filters.institutionType) &&
    (!filters.plate || vehiclePlate(item) === filters.plate) &&
    inLocalRange(item, range));
  const time = item => toJsDate(item.submitted_at)?.getTime() || 0;
  state.suspicious = national.length
    ? [...state.suspiciousOwn, ...national].sort((left, right) => time(right) - time(left))
    : state.suspiciousOwn;
}

function showSuspiciousNote(text) {
  const note = $("#suspiciousNationalNote");
  if (!note) return;
  note.hidden = !text;
  note.textContent = text;
}

async function loadSuspiciousVehicles({ reset = false } = {}) {
  if (!permission("suspicious_vehicles_read")) return;
  const loading = $("#suspiciousLoading");
  loading.hidden = false;
  loading.textContent = "Cargando antecedentes…";
  try {
    const range = localDayRange($("#suspiciousFrom")?.value, $("#suspiciousTo")?.value);
    const typeFilter = $("#suspiciousTypeFilter")?.value || "all";
    const filters = {
      pageSize: 50,
      status: $("#suspiciousStatus")?.value || "all",
      institutionType: $("#suspiciousInstitution")?.value || "all",
      ...scopeFilter("#suspiciousUnitFilter"),
      plate: normalizePlate($("#suspiciousPlate")?.value || ""),
      // El servidor corta el día en hora UTC: se pide un día más y aquí se
      // ajusta al día local.
      from: range.fromMs == null ? null : new Date(range.fromMs).toISOString(),
      to: range.toMs == null ? null : new Date(range.toMs + 86_400_000).toISOString().slice(0, 10),
    };
    const requestId = (state.suspiciousRequestId || 0) + 1;
    state.suspiciousRequestId = requestId;
    const isCurrent = () => state.suspiciousRequestId === requestId;
    const national = canConsultNationalSuspicious(state.profile);

    const [ownResult, nationalResult] = await Promise.allSettled([
      listManagedSuspicious({ filters, range, typeFilter, cursor: reset ? null : state.suspiciousCursor, isCurrent }),
      national && reset ? listNationalSuspicious() : Promise.resolve(null),
    ]);
    if (!isCurrent()) return;

    if (ownResult.status === "rejected") {
      if (!national || nationalResult.status === "rejected") throw ownResult.reason;
      technicalError("suspicious-list", ownResult.reason);
    }
    const own = ownResult.status === "fulfilled" ? ownResult.value : { found: [], cursor: null };
    state.suspiciousOwn = reset ? own.found : [...state.suspiciousOwn, ...own.found];
    state.suspiciousCursor = own.cursor;

    if (national && reset) {
      if (nationalResult.status === "rejected") {
        technicalError("suspicious-national-read", nationalResult.reason);
        state.suspiciousNational = [];
        showSuspiciousNote("No fue posible cargar los sospechosos nacionales: la lista está incompleta. Usa BUSCAR para reintentar.");
      } else {
        const { items, truncated } = nationalResult.value;
        state.suspiciousNational = items;
        showSuspiciousNote(`Vista nacional: ${items.length} vehículos sospechosos aprobados en SKANO. Los que no ingresaste son solo de consulta.` +
          (ownResult.status === "rejected" ? " No fue posible cargar tus propios registros: usa BUSCAR para reintentar." : "") +
          (truncated ? " Hay más registros de los que se pueden mostrar: la lista está incompleta." : ""));
      }
    } else if (!national) {
      state.suspiciousNational = [];
      showSuspiciousNote("");
    }

    mergeSuspicious(filters, range);
    renderSuspiciousVehicles();
    renderRecentMovements();
    if (reset) loadDashboardAggregates();
  } catch (error) {
    technicalError("suspicious-list", error);
    loading.textContent = cleanError(error, "No fue posible cargar los antecedentes.");
  }
}

function visibleSuspiciousByType() {
  const typeFilter = $("#suspiciousTypeFilter")?.value || "all";
  if (typeFilter === "all") return state.suspicious;
  return state.suspicious.filter(item => matchesVehicleType(item, typeFilter));
}

function renderSuspiciousVehicles() {
  const body = $("#suspiciousTable tbody");
  body.innerHTML = visibleSuspiciousByType().map(item => {
    const status = item.status || "";
    const consult = item._nationalConsult === true || item.consult_only === true;
    const origin = item.institution || (item.source === "operations" ? "OPERACIONES SKANO" : item.institution_type);
    return `<tr>
      <td data-label="PPU"><strong class="plate">${escapeHtml(informed(item.plate || item.observed_plate))}</strong></td>
      <td data-label="Vehículo">${escapeHtml(informed([item.brand, item.model].filter(Boolean).join(" ")))}<small>${escapeHtml(informed(item.color))}</small></td>
      <td data-label="Tipo">${escapeHtml(informed(vehicleTypeText(item)))}</td>
      <td data-label="Origen">${escapeHtml(informed(origin))}${item.unit_name ? originDetailHtml(item) : consult ? "" : `<small>${escapeHtml(informed(item.submitted_by_name))}</small>`}</td>
      <td data-label="Fecha">${escapeHtml(safeDate(item.submitted_at))}</td>
      <td data-label="Estado"><span class="pill ${status === "approved" ? "on" : status === "pending_review" ? "pending" : "off"}">${escapeHtml(suspiciousStatusLabel(status))}</span></td>
      <td data-label="Acción"><button class="text-button suspicious-detail-button" data-id="${escapeHtml(item.id)}">${consult ? "CONSULTAR" : "VER DETALLE"}</button></td>
    </tr>`;
  }).join("");
  $("#suspiciousLoading").hidden = true;
  $("#suspiciousEmpty").hidden = visibleSuspiciousByType().length !== 0;
  $("#suspiciousEmpty").textContent = state.suspiciousCursor
    ? "Sin coincidencias en lo revisado hasta ahora. Usa CARGAR MÁS para seguir buscando."
    : canConsultNationalSuspicious(state.profile)
      ? "No hay sospechosos con estos filtros. La vista nacional solo incluye los aprobados y vigentes."
      : canConsultNational(state.profile)
        ? "No hay sospechosos con estos filtros. Aquí solo aparecen los de tu unidad o los tuyos; los encargos de todo el país están en Vehículos con encargo."
      : "No hay antecedentes para los filtros seleccionados.";
  $("#loadMoreSuspicious").hidden = !state.suspiciousCursor;
  $$(".suspicious-detail-button").forEach(button => button.addEventListener("click", () => openSuspiciousDetail(button.dataset.id)));
}

const detailFields = {
  "Vehículo": [["PPU", "plate"], ["PPU observada", "observed_plate"], ["Marca", "brand"], ["Modelo", "model"], ["Color", "color"], ["Año", "year"], ["Tipo", "type"]],
  "Ubicación": [["Región", "region"], ["Comuna", "commune"], ["Lugar de observación", "observation_place"], ["Fecha de avistamiento", "observed_at"]],
  "Antecedentes": [["Observaciones", "observations"], ["Características", "vehicle_characteristics"], ["Categoría modus operandi", "modus_operandi_category"], ["Descripción modus operandi", "modus_operandi_description"], ["Referencia institucional", "institutional_reference"], ["Robado al momento del envío", "stolen_at_time_of_submission"], ["Tipo de reporte", "report_type"], ["Tipo de envío", "submission_type"]],
  "Origen institucional": [["Institución", "institution"], ["Tipo institucional", "institution_type"], ["Fuente", "source"], ["Descripción de origen", "display_source"], ["UID creador", "submitted_by_uid"], ["Unidad", "unit_name"], ["Ciudad de la unidad", "unit_commune"], ["Grado", "submitted_by_rank"], ["Creador", "submitted_by_name"], ["Correo", "submitted_by_email"]],
  "Validaciones": [["Biometría confirmada", "biometric_confirmed"], ["Biometría confirmada el", "biometric_confirmed_at"], ["Declaración aceptada", "responsibility_declaration_accepted"], ["Identidad confirmada", "identity_confirmed"], ["Origen institucional", "institutional_reported"], ["Reporte policial", "police_reported"], ["Marcado sospechoso", "suspicious_reported"]],
  "Auditoría": [["Estado", "status"], ["Enviado el", "submitted_at"], ["Actualizado el", "updated_at"], ["Revisado por", "reviewed_by"], ["Revisado el", "reviewed_at"], ["Motivo de rechazo", "rejection_reason"], ["Proyección activa", "active_vehicle_id"], ["Cerrado por", "closed_by"], ["Cerrado el", "closed_at"], ["Motivo de cierre", "closed_reason"]],
};

function detailValue(item, key) {
  return key.endsWith("_at") ? (item[key] ? safeDate(item[key]) : "No informado") : informed(item[key]);
}

function clearSuspiciousEvidence() {
  state.suspiciousEvidenceUrls.forEach(url => URL.revokeObjectURL(url));
  state.suspiciousEvidenceUrls = [];
  state.suspiciousEvidenceIndex = 0;
  $("#suspiciousEvidence").hidden = false;
  $("#suspiciousEvidenceEmpty").hidden = false;
  $("#suspiciousEvidenceEmpty").textContent = "Sin evidencia fotográfica registrada";
  $("#suspiciousEvidenceGallery").hidden = true;
  $("#suspiciousEvidenceThumbnails").replaceChildren();
}

function showSuspiciousEvidence(index) {
  if (!state.suspiciousEvidenceUrls.length) return;
  const bounded = (index + state.suspiciousEvidenceUrls.length) % state.suspiciousEvidenceUrls.length;
  state.suspiciousEvidenceIndex = bounded;
  const url = state.suspiciousEvidenceUrls[bounded];
  $("#suspiciousEvidenceMain").src = url;
  $("#suspiciousEvidenceExpanded").src = url;
  $("#previousEvidence").disabled = state.suspiciousEvidenceUrls.length < 2;
  $("#nextEvidence").disabled = state.suspiciousEvidenceUrls.length < 2;
  $$(".evidence-thumbnail").forEach((button, buttonIndex) => {
    button.setAttribute("aria-current", buttonIndex === bounded ? "true" : "false");
  });
}

async function loadEvidenceBlob(submissionId, path) {
  if (state.profile?.is_portal_officer !== true) return getBlob(storageRef(storage, path));
  const index = Number(/photo_(\d)\.jpg$/.exec(path)?.[1]);
  const response = await callables.portalEvidence({ action: "get", submissionId, index });
  const bytes = Uint8Array.from(atob(response.data.data), char => char.charCodeAt(0));
  return new Blob([bytes], { type: "image/jpeg" });
}

async function renderSuspiciousEvidence(item) {
  clearSuspiciousEvidence();
  const paths = validatedEvidencePaths(item);
  if (!paths.length) return;
  let blobs;
  try {
    blobs = await Promise.all(paths.map(path => loadEvidenceBlob(item.id, path)));
  } catch (error) {
    technicalError("suspicious-evidence", error);
    $("#suspiciousEvidenceEmpty").textContent = "No fue posible cargar la evidencia fotográfica.";
    return;
  }
  state.suspiciousEvidenceUrls = blobs.map(blob => URL.createObjectURL(blob));
  $("#suspiciousEvidenceEmpty").hidden = true;
  $("#suspiciousEvidenceGallery").hidden = false;
  const thumbnails = $("#suspiciousEvidenceThumbnails");
  state.suspiciousEvidenceUrls.forEach((url, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "evidence-thumbnail";
    button.setAttribute("aria-label", `Ver fotografía ${index + 1}`);
    const image = document.createElement("img");
    image.src = url;
    image.alt = `Miniatura de evidencia ${index + 1}`;
    button.append(image);
    button.addEventListener("click", () => showSuspiciousEvidence(index));
    thumbnails.append(button);
  });
  showSuspiciousEvidence(0);
}

// Mensaje cuando la ficha no se puede abrir. Conserva el detalle del
// servidor para diagnóstico (p. ej. una versión antigua de la función).
function suspiciousDetailErrorMessage(error) {
  const code = String(error?.code || "").replace(/^functions\//, "");
  const server = String(error?.message || "").trim();
  const detail = server && server.toLowerCase() !== code ? ` (${server})` : "";
  if (typeof navigator !== "undefined" && navigator.onLine === false) return "Sin conexión con el servidor. Reintenta cuando vuelva la conexión.";
  if (code === "unavailable" || code === "deadline-exceeded") return `No fue posible contactar al servidor${detail}. Reintenta.`;
  if (code === "unauthenticated") return "Tu sesión expiró. Vuelve a iniciar sesión y reintenta.";
  if (code === "permission-denied") return `El servidor no autorizó abrir esta ficha${detail}.`;
  if (code === "not-found") return "La ficha ya no existe o fue eliminada.";
  return `No fue posible abrir la ficha${detail}. Reintenta.`;
}

async function openSuspiciousDetail(id) {
  clearSuspiciousEvidence();
  // Mientras carga, o si falla, no queda a la vista ninguna ficha ni acción
  // de otro registro: antes, ante un error, seguían visibles los botones
  // del expediente abierto anteriormente y apuntaban a ese registro.
  state.selectedSuspicious = null;
  for (const selector of ["#approveSuspicious", "#rejectSuspicious", "#closeSuspicious"]) {
    if ($(selector)) $(selector).hidden = true;
  }
  // Registro nacional ajeno: sus datos ya están en la lista y el servidor no
  // entrega nada más.
  const consult = state.suspicious.find(entry => entry._nationalConsult === true && entry.id === id);
  if (consult) {
    $("#suspiciousDetailTitle").textContent = vehiclePlate(consult) || "Detalle institucional";
    $("#suspiciousDetailContent").innerHTML = consultDetailHtml(consult);
    $("#suspiciousEvidence").hidden = true;
    if (!$("#suspiciousDetailDialog").open) $("#suspiciousDetailDialog").showModal();
    return true;
  }
  $("#suspiciousDetailTitle").textContent = "Cargando ficha…";
  $("#suspiciousDetailContent").innerHTML = '<div class="inline-state">Cargando ficha completa…</div>';
  if (!$("#suspiciousDetailDialog").open) $("#suspiciousDetailDialog").showModal();

  let item;
  try {
    const response = await callables.getSuspicious({ id });
    item = response.data?.submission;
    if (!item) throw new Error("Respuesta inesperada");
  } catch (error) {
    technicalError("suspicious-detail", error);
    $("#suspiciousDetailTitle").textContent = "Ficha no disponible";
    const box = document.createElement("div");
    box.className = "inline-state";
    const text = document.createElement("p");
    text.setAttribute("role", "alert");
    text.textContent = suspiciousDetailErrorMessage(error);
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "secondary";
    retry.textContent = "REINTENTAR";
    retry.addEventListener("click", () => openSuspiciousDetail(id));
    box.append(text, retry);
    $("#suspiciousDetailContent").replaceChildren(box);
    return false;
  }

  state.selectedSuspicious = item;
  $("#suspiciousDetailTitle").textContent = item.plate || item.observed_plate || "Detalle institucional";
  if (item.consult_only === true) {
    $("#suspiciousDetailContent").innerHTML = consultDetailHtml(item);
    $("#suspiciousEvidence").hidden = true;
    return true;
  }
  $("#suspiciousDetailContent").innerHTML = Object.entries(detailFields).map(([title, fields]) =>
    `<section><h3>${escapeHtml(title)}</h3><dl>${fields.map(([label, key]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(detailValue(item, key))}</dd></div>`).join("")}</dl></section>`
  ).join("");
  // La evidencia no impide usar la ficha: renderSuspiciousEvidence informa
  // su propio error dentro de la sección de fotografías.
  await renderSuspiciousEvidence(item).catch(error => technicalError("suspicious-evidence", error));
  renderInstitutionalManagement({
    item,
    kind: "suspicious",
    container: $("#suspiciousDetailContent"),
    profile: state.profile,
    uid: state.user?.uid,
    callables,
    cleanError,
    onChanged: async () => {
      await loadSuspiciousVehicles({ reset: true });
      await openSuspiciousDetail(item.id);
    }
  });
  renderRecordHistory({ id: item.id, container: $("#suspiciousDetailContent"), callables });
  $("#approveSuspicious").hidden = item.status !== "pending_review" || !permission("suspicious_vehicles_review");
  $("#rejectSuspicious").hidden = item.status !== "pending_review" || !permission("suspicious_vehicles_review");
  $("#closeSuspicious").hidden = item.status !== "approved" || !permission("suspicious_vehicles_deactivate") ||
    (state.profile?.is_portal_officer === true && !isOwnRecord(item, state.user?.uid));
  return true;
}

async function performSuspiciousAction(action, reason = null) {
  const item = state.selectedSuspicious;
  if (!item) return false;

  if (action !== "approve" && !reason?.trim()) {
    $("#suspiciousReasonMessage").textContent = "Debes ingresar un motivo.";
    return false;
  }

  const button = action === "approve" ? $("#approveSuspicious") : $("#confirmSuspiciousReason");
  setBusy(button, true, action === "approve" ? "APROBANDO…" : "PROCESANDO…");
  $("#suspiciousActionMessage").textContent = "";
  $("#suspiciousReasonMessage").textContent = "";

  try {
    const callable = action === "approve"
      ? callables.approveSuspicious
      : action === "reject"
        ? callables.rejectSuspicious
        : callables.closeSuspicious;

    await callable({ id: item.id, reason: action === "approve" ? null : reason.trim() });

    if ($("#suspiciousReasonDialog")?.open) $("#suspiciousReasonDialog").close();
    if ($("#suspiciousDetailDialog")?.open) $("#suspiciousDetailDialog").close();
    clearSuspiciousEvidence();
    state.pendingSuspiciousAction = null;
    state.selectedSuspicious = null;

    await loadSuspiciousVehicles({ reset: true });
    notice(
      action === "approve"
        ? "Antecedente aprobado como vehículo de interés institucional."
        : action === "reject"
          ? "Antecedente rechazado; se conserva el historial."
          : "Antecedente desactivado y cerrado."
    );
    return true;
  } catch (error) {
    technicalError(`suspicious-${action}`, error);
    const target = action === "approve" ? $("#suspiciousActionMessage") : $("#suspiciousReasonMessage");
    target.textContent = cleanError(error, "No fue posible completar la acción.");
    return false;
  } finally {
    setBusy(button, false);
  }
}

function openSuspiciousReason(action) {
  if (!state.selectedSuspicious) return;
  state.pendingSuspiciousAction = action;
  $("#suspiciousReasonForm").reset();
  $("#suspiciousReasonMessage").textContent = "";
  $("#suspiciousReasonTitle").textContent = action === "reject" ? "Rechazar antecedente" : "Cerrar antecedente";
  $("#suspiciousReasonIntro").textContent = action === "reject"
    ? "El antecedente se conservará para trazabilidad. Indica el motivo del rechazo."
    : "El expediente permanecerá en el historial. Indica el motivo del cierre o desactivación.";
  $("#confirmSuspiciousReason").textContent = action === "reject" ? "CONFIRMAR RECHAZO" : "CONFIRMAR CIERRE";
  $("#suspiciousReasonDialog").showModal();
  $("#suspiciousReasonText").focus();
}

function closeSuspiciousReason() {
  if ($("#suspiciousReasonDialog")?.open) $("#suspiciousReasonDialog").close();
  state.pendingSuspiciousAction = null;
  $("#suspiciousReasonMessage").textContent = "";
}

$("#refreshSuspicious")?.addEventListener("click", () => loadSuspiciousVehicles({ reset: true }));
$("#loadMoreSuspicious")?.addEventListener("click", () => loadSuspiciousVehicles());
$("#suspiciousPlate")?.addEventListener("keydown", event => { if (event.key === "Enter") loadSuspiciousVehicles({ reset: true }); });
$("#openSuspiciousCreate")?.addEventListener("click", () => {
  if (!permission("suspicious_vehicles_create")) {
    notice("No tienes permiso para crear vehículos sospechosos.", "error");
    return;
  }

  $("#suspiciousCreateForm")?.reset();
  $("#suspiciousCreateMessage").textContent = "";
  if ($("#suspiciousEvidenceSelection")) {
    $("#suspiciousEvidenceSelection").textContent = "Fotografías opcionales: puedes adjuntar hasta 3.";
  }
  $("#suspiciousCreateDialog").showModal();
});
$("[data-close-suspicious-create]")?.addEventListener("click", () => $("#suspiciousCreateDialog").close());
$("[data-close-suspicious-detail]")?.addEventListener("click", () => $("#suspiciousDetailDialog").close());
$("#suspiciousDetailDialog")?.addEventListener("close", clearSuspiciousEvidence);
$("#previousEvidence")?.addEventListener("click", () => showSuspiciousEvidence(state.suspiciousEvidenceIndex - 1));
$("#nextEvidence")?.addEventListener("click", () => showSuspiciousEvidence(state.suspiciousEvidenceIndex + 1));
$("#openEvidenceLightbox")?.addEventListener("click", () => $("#suspiciousEvidenceLightbox").showModal());
$("[data-close-evidence-lightbox]")?.addEventListener("click", () => $("#suspiciousEvidenceLightbox").close());
$("#approveSuspicious")?.addEventListener("click", () => performSuspiciousAction("approve"));
$("#rejectSuspicious")?.addEventListener("click", () => openSuspiciousReason("reject"));
$("#closeSuspicious")?.addEventListener("click", () => openSuspiciousReason("close"));
$$('[data-close-suspicious-reason]').forEach(button => button.addEventListener("click", closeSuspiciousReason));
$("#suspiciousReasonForm")?.addEventListener("submit", async event => {
  event.preventDefault();
  const action = state.pendingSuspiciousAction;
  if (!action) return;
  const reason = $("#suspiciousReasonText").value.trim();
  await performSuspiciousAction(action, reason);
});

function selectedEvidenceFiles() {
  const input = $("#suspiciousEvidenceFiles");
  return input?.files ? [...input.files] : [];
}

async function compressEvidenceToJpeg(file) {
  if (!file?.type?.startsWith("image/")) {
    throw new Error("invalid-image");
  }

  const bitmap = await createImageBitmap(file);
  const maxSide = 1280;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext("2d", { alpha: false });
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();

  const blob = await new Promise(resolve => {
    canvas.toBlob(resolve, "image/jpeg", 0.72);
  });

  if (!blob || blob.size <= 0 || blob.size > 8 * 1024 * 1024) {
    throw new Error("invalid-image-size");
  }

  return blob;
}

async function uploadSuspiciousEvidence(submissionId, files) {
  const blobs = await Promise.all(
    files.map(file => compressEvidenceToJpeg(file))
  );
  if (state.profile?.is_portal_officer === true) {
    return uploadPortalEvidence(submissionId, "suspicious_vehicle", blobs);
  }
  const paths = [];

  for (let index = 0; index < blobs.length; index += 1) {
    const path = `institutional_vehicle_submissions/${state.user.uid}/${submissionId}/evidence/photo_${index + 1}.jpg`;

    await uploadBytes(
      storageRef(storage, path),
      blobs[index],
      {
        contentType: "image/jpeg",
        customMetadata: {
          uploader_uid: state.user.uid,
          submission_id: submissionId,
          report_type: "suspicious_vehicle"
        }
      }
    );

    paths.push(path);
  }

  return {
    paths,
    primaryPath: paths[0],
    count: paths.length
  };
}

$("#suspiciousEvidenceFiles")?.addEventListener("change", event => {
  const files = [...(event.currentTarget.files || [])];
  const message = $("#suspiciousEvidenceSelection");

  if (!message) return;

  if (!files.length) {
    message.textContent = "Fotografías opcionales: puedes adjuntar hasta 3.";
    return;
  }

  if (files.length > 3) {
    message.textContent = "Máximo 3 fotografías.";
    event.currentTarget.value = "";
    return;
  }

  message.textContent = `${files.length} fotografía${files.length === 1 ? "" : "s"} seleccionada${files.length === 1 ? "" : "s"}.`;
});

$("#suspiciousCreateForm")?.addEventListener("submit", async event => {
  event.preventDefault();

  if (!permission("suspicious_vehicles_create")) {
    notice("No tienes permiso para crear vehículos sospechosos.", "error");
    return;
  }

  const form = event.currentTarget;
  const submitButton = form.querySelector('button[type="submit"]');
  const files = selectedEvidenceFiles();

  if (files.length > 3) {
    $("#suspiciousCreateMessage").textContent = "Puedes adjuntar un máximo de 3 fotografías.";
    return;
  }

  if (files.some(file => !file?.type?.startsWith("image/"))) {
    $("#suspiciousCreateMessage").textContent = "Solo puedes adjuntar archivos de imagen.";
    return;
  }

  const formData = new FormData(form);
  const data = Object.fromEntries(formData.entries());
  delete data.evidence_files;
  data.year = data.year ? Number(data.year) : null;

  const motivoCampo = form.elements.namedItem("observations");

  if (!motivoCampo) {
    $("#suspiciousCreateMessage").textContent =
      "No se encontro el campo Motivo de sospecha.";
    return;
  }

  const motivo = String(motivoCampo.value || "").trim();

  if (!motivo) {
    $("#suspiciousCreateMessage").textContent =
      "Debes indicar el motivo de sospecha.";
    motivoCampo.focus();
    return;
  }

  data.observations = motivo;

  const normalizedPlate = normalizePlate(data.plate || "");
  if (normalizedPlate.length < 5 || normalizedPlate.length > 8) {
    $("#suspiciousCreateMessage").textContent = "Ingresa una patente válida.";
    return;
  }
  data.plate = normalizedPlate;

  // Mismos requisitos que el formulario de vehículos con encargo.
  if (!String(data.brand || "").trim() || !String(data.model || "").trim()) {
    $("#suspiciousCreateMessage").textContent = "Marca y modelo son obligatorios.";
    return;
  }

  if (!data.vehicle_type) {
    $("#suspiciousCreateMessage").textContent = "Selecciona el tipo de vehículo.";
    return;
  }

  // Patente fuera del formato habitual: no se rechaza, se pide confirmar.
  const suspiciousPlateProblem = plateValidationMessage(normalizedPlate, data.vehicle_type);
  const suspiciousPlateConfirmed = data.plate_format_confirmed === "on";
  delete data.plate_format_confirmed;
  if (suspiciousPlateProblem && !suspiciousPlateConfirmed) {
    $("#suspiciousPlateConfirm").hidden = false;
    $("#suspiciousCreateMessage").textContent = suspiciousPlateProblem;
    return;
  }

  const responsibilityAccepted = data.responsibility_accepted === "on";
  delete data.responsibility_accepted;
  if (!responsibilityAccepted) {
    $("#suspiciousCreateMessage").textContent = "Debes aceptar la declaración de responsabilidad.";
    return;
  }

  const submissionId = doc(
    collection(db, "institutional_vehicle_submissions")
  ).id;

  $("#suspiciousCreateMessage").textContent = "";
  setBusy(submitButton, true, "SUBIENDO EVIDENCIA…");

  try {
    const evidence = await uploadSuspiciousEvidence(submissionId, files);

    submitButton.textContent = "GUARDANDO…";

    const response = await callables.createSuspicious({
      submissionId,
      vehicle: data,
      evidence,
      responsibility_accepted: true,
      form_version: 2,
      plate_format_confirmed: Boolean(suspiciousPlateProblem && suspiciousPlateConfirmed)
    });

    if (!response.data?.ok) {
      throw new Error("Respuesta inesperada");
    }

    form.reset();
    if ($("#suspiciousEvidenceSelection")) {
      $("#suspiciousEvidenceSelection").textContent = "Fotografías opcionales: puedes adjuntar hasta 3.";
    }

    $("#suspiciousCreateDialog").close();
    await loadSuspiciousVehicles({ reset: true });

    notice(
      state.profile?.is_institutional === true
        ? "Antecedente enviado a Operaciones SKANO para revisión."
        : "Vehículo de interés institucional guardado como pendiente de revisión."
    );
  } catch (error) {
    technicalError("suspicious-create", error);

    $("#suspiciousCreateMessage").textContent =
      error?.message === "invalid-image"
        ? "Solo puedes adjuntar archivos de imagen."
        : error?.message === "invalid-image-size"
          ? "Una de las fotografías no pudo procesarse correctamente."
          : cleanError(error, "No fue posible guardar el antecedente.");
  } finally {
    setBusy(submitButton, false);
  }
});

/* =========================================================
   TIPOS DE VEHÍCULO (formularios y filtros)
   ========================================================= */

function populateVehicleTypeControls() {
  document.querySelectorAll(".vehicle-type-select, .vehicle-type-filter").forEach(select => {
    if (select.dataset.populated === "1") return;
    VEHICLE_TYPES.forEach(type => {
      const option = document.createElement("option");
      option.value = type.code;
      option.textContent = type.label;
      select.append(option);
    });
    select.dataset.populated = "1";
  });
}

populateVehicleTypeControls();
$("#vehicleTypeFilter")?.addEventListener("change", () => renderVehicles());
["#suspiciousTypeFilter", "#suspiciousStatus", "#suspiciousInstitution", "#suspiciousFrom", "#suspiciousTo"].forEach(selector => {
  $(selector)?.addEventListener("change", () => loadSuspiciousVehicles({ reset: true }));
});


/* =========================================================
   INSTITUCIONES, UNIDADES Y FUNCIONARIOS (administrador general)
   ========================================================= */

const directory = createPortalDirectory({
  root: $("#directoryRoot"),
  callables,
  notice,
  // Correo con identidad SKANO; si el servidor de correo falla, se usa el
  // mensaje estándar de Firebase para que el funcionario no quede sin enlace.
  sendAccessLink: async ({ uid, email }) => {
    try {
      await callables.manageDirectory({ action: "send_access_link", uid });
    } catch (error) {
      if (!/internal|unavailable|deadline-exceeded/.test(String(error?.code || ""))) throw error;
      technicalError("access-link", error);
      await sendPasswordResetEmail(auth, email);
    }
  },
  onChange: ({ institutions, units }) => {
    ["#vehicleUnitFilter", "#suspiciousUnitFilter"].forEach(selector => {
      const select = $(selector);
      if (!select) return;
      const current = select.value;
      select.replaceChildren(new Option("Todas las unidades", ""));
      institutions.forEach(institution => {
        const group = document.createElement("optgroup");
        group.label = institution.name;
        group.append(new Option(`Toda la institución (${institution.name})`, `i:${institution.id}`));
        units.filter(unit => unit.institution_id === institution.id).forEach(unit => {
          group.append(new Option(`${unit.name}, ${unit.commune}`, `u:${unit.id}`));
        });
        select.append(group);
      });
      select.value = current;
      if (select.selectedIndex < 0) select.value = "";
    });
  }
});

$("#vehicleUnitFilter")?.addEventListener("change", () => loadVehicles());
$("#suspiciousUnitFilter")?.addEventListener("change", () => loadSuspiciousVehicles({ reset: true }));
