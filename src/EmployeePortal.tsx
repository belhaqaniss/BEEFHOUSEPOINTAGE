import {countedDeparture} from "../server/closing-hours.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiUrl } from "./apiUrl";
import CameraQrScanner from "./CameraQrScanner";
import { downloadEmployeeHoursPdf, type EmployeeMonthReport } from "./employeeHoursPdf";
import SignaturePad from "./SignaturePad";

type Dashboard = {
  employee: { first: string; last: string; role: string; username: string };
  hasOpenArrival: boolean;
  punchBlockedReason?: string | null;
  lastEvent?: { type: string; timestamp: string; service: string; workDate: string } | null;
  history: { type: string; timestamp: string; service: string; workDate: string }[];
  schedule: { workDate: string; service: string; startMinutes: number; endMinutes: number; closing: boolean }[];
  accumulatedMinutes: number;
  accumulatedMonth: string;
  monthlyHours?: EmployeeMonthReport;
  sharedHours?: {month:string;beefMinutes:number;crabsMinutes:number|null;totalMinutes:number|null;status:'ok'|'unavailable'};
  leaveRequests: { id:number; startDate:string; endDate:string; reason:string; status:"pending"|"approved"|"rejected"|"cancelled"; reviewedAt?:string|null; createdAt:string }[];
};

const request = async (data: object, token = "") => {
  const response = await fetch(apiUrl(), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(data),
  });
  const raw = await response.text();
  let result: any;
  try {
    result = JSON.parse(raw);
  } catch {
    throw new Error("Réponse invalide du serveur");
  }
  if (!response.ok || result?.success === false) throw new Error(result.message || "Erreur serveur");
  return result;
};

const time = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

const currentParisMonth = () => {
  const parts = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit" }).formatToParts(new Date());
  const part = (type: string) => parts.find((item) => item.type === type)?.value || "";
  return `${part("year")}-${part("month")}`;
};

const monthLabel = (month: string) => new Date(`${month}-01T12:00:00`).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
const duration = (minutes: number) => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
const shiftTime = (timestamp: string) => new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
}).format(new Date(timestamp));

const moveMonth = (month: string, offset: number) => {
  const date = new Date(`${month}-01T12:00:00`);
  date.setMonth(date.getMonth() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
};

const tokenFromQrValue = (value: string) => {
  const cleanValue = value.trim();
  try {
    return new URL(cleanValue, window.location.origin).searchParams.get("scan") || cleanValue;
  } catch {
    return cleanValue;
  }
};

export default function EmployeePortal() {
  const [employeeToken, setEmployeeToken] = useState(() => localStorage.getItem("employee-token") || "");
  const [login, setLogin] = useState({ username: "", password: "" });
  const [showPassword, setShowPassword] = useState(false);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [scanToken, setScanToken] = useState(() => sessionStorage.getItem("employee-scan-token") || "");
  const [scanExpires, setScanExpires] = useState(() => sessionStorage.getItem("employee-scan-expires") || "");
  const [signature, setSignature] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [passwordForm, setPasswordForm] = useState({ current: "", next: "", confirm: "" });
  const [hoursMonth, setHoursMonth] = useState(currentParisMonth);
  const [leaveForm, setLeaveForm] = useState({ startDate: "", endDate: "", reason: "" });
  const [leaveBusy, setLeaveBusy] = useState(false);
  const latestLoad = useRef(0);
  const qrToken = useMemo(() => new URLSearchParams(window.location.search).get("scan") || "", []);

  const load = async (token = employeeToken, month = hoursMonth) => {
    if (!token) return;
    const loadId = ++latestLoad.current;
    try {
      const result = await request({ action: "employeeDashboard", month }, token);
      if (loadId !== latestLoad.current) return;
      setDashboard(result);
      setError("");
    } catch (reason) {
      if (loadId !== latestLoad.current) return;
      localStorage.removeItem("employee-token");
      setEmployeeToken("");
      setDashboard(null);
      setError(reason instanceof Error ? reason.message : "Session expirée");
    }
  };

  const activateQr = useCallback(async (token: string) => {
    try {
      setError("");
      const result = await request({ action: "beginEmployeeScan", qrToken: token });
      sessionStorage.setItem("employee-scan-token", result.scanToken);
      sessionStorage.setItem("employee-scan-expires", result.expiresAt);
      setScanToken(result.scanToken);
      setScanExpires(result.expiresAt);
      setMessage("QR code validé. Vous pouvez maintenant signer votre pointage.");
      const url = new URL(window.location.href);
      url.searchParams.delete("scan");
      window.history.replaceState({}, "", url);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "QR code invalide");
    }
  }, []);

  const handleDetected = useCallback((value: string) => {
    setCameraOpen(false);
    const token = tokenFromQrValue(value);
    if (!token) {
      setError("Ce QR code ne contient pas de pointage valide.");
      return;
    }
    void activateQr(token);
  }, [activateQr]);

  useEffect(() => {
    if (employeeToken) void load(employeeToken, hoursMonth);
  }, [employeeToken, hoursMonth]);

  useEffect(() => {
    if (!employeeToken) return;
    const timer = window.setInterval(() => void load(employeeToken, hoursMonth), dashboard?.punchBlockedReason?.startsWith("Attendez") ? 5_000 : 30_000);
    return () => window.clearInterval(timer);
  }, [employeeToken, hoursMonth, dashboard?.punchBlockedReason]);

  useEffect(() => {
    if (qrToken) void activateQr(qrToken);
  }, [activateQr, qrToken]);

  const authenticate = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await request({ action: "employeeLogin", ...login });
      localStorage.setItem("employee-token", result.token);
      setEmployeeToken(result.token);
      setLogin({ username: "", password: "" });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Connexion impossible");
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    try {
      await request({ action: "employeeLogout" }, employeeToken);
    } catch {
      // La déconnexion locale reste possible si le serveur est temporairement inaccessible.
    }
    localStorage.removeItem("employee-token");
    setEmployeeToken("");
    setDashboard(null);
  };

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    setMessage("");
    if (passwordForm.next !== passwordForm.confirm) {
      setError("La confirmation ne correspond pas au nouveau mot de passe.");
      return;
    }
    if (passwordForm.next.length < 4) {
      setError("Le nouveau mot de passe doit contenir au moins 4 caractères.");
      return;
    }
    setPasswordBusy(true);
    try {
      await request({ action: "employeeChangePassword", currentPassword: passwordForm.current, newPassword: passwordForm.next }, employeeToken);
      setPasswordForm({ current: "", next: "", confirm: "" });
      setPasswordVisible(false);
      setPasswordOpen(false);
      setMessage("Votre mot de passe a été modifié avec succès.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Modification du mot de passe impossible");
    } finally {
      setPasswordBusy(false);
    }
  };

  const submit = async () => {
    if (!signature || !scanToken) return;
    setBusy(true);
    setError("");
    try {
      const result = await request({ action: "employeePointage", scanToken, signature }, employeeToken);
      sessionStorage.removeItem("employee-scan-token");
      sessionStorage.removeItem("employee-scan-expires");
      setScanToken("");
      setScanExpires("");
      setSignature("");
      setMessage(`${result.mode} enregistrée avec succès · service ${result.service}.`);
      await load(employeeToken, hoursMonth);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Pointage impossible");
    } finally {
      setBusy(false);
    }
  };

  const requestLeave = async (event: React.FormEvent) => {
    event.preventDefault();
    setLeaveBusy(true);
    setError("");
    setMessage("");
    try {
      await request({ action: "employeeRequestLeave", ...leaveForm }, employeeToken);
      setLeaveForm({ startDate: "", endDate: "", reason: "" });
      setMessage("Votre demande de congé a été envoyée au Super Admin.");
      await load(employeeToken, hoursMonth);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Envoi de la demande impossible");
    } finally {
      setLeaveBusy(false);
    }
  };

  const cancelLeave = async (id: number) => {
    if (!confirm("Annuler cette demande de congé ?")) return;
    setLeaveBusy(true);
    setError("");
    try {
      await request({ action: "employeeCancelLeave", id }, employeeToken);
      setMessage("La demande de congé a été annulée.");
      await load(employeeToken, hoursMonth);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Annulation impossible");
    } finally {
      setLeaveBusy(false);
    }
  };

  const scanValid = Boolean(scanToken && scanExpires && new Date(scanExpires) > new Date());
  const camera = cameraOpen ? <CameraQrScanner onDetected={handleDetected} onClose={() => setCameraOpen(false)}/> : null;
  const activeReport = dashboard?.monthlyHours?.month === hoursMonth ? dashboard.monthlyHours : null;
  const sharedAccount = Boolean(dashboard?.sharedHours);
  const sharedHours = dashboard?.sharedHours?.month === hoursMonth ? dashboard.sharedHours : null;

  if (!employeeToken) {
    return (
      <main className="employee-page">
        <section className="employee-login-card">
          <button className="employee-back" onClick={() => { window.location.href = window.location.origin; }}>← Administration</button>
          <div className="employee-mark">BH</div>
          <small>ESPACE EMPLOYÉ</small>
          <h1>Bonjour</h1>
          <p>{scanValid ? "QR validé. Connectez-vous pour signer votre pointage." : "Connectez-vous puis scannez le QR affiché au restaurant."}</p>
          {message && <div className="employee-success">{message}</div>}
          <form onSubmit={authenticate}>
            <label>Identifiant<input autoFocus required autoComplete="username" value={login.username} onChange={(event) => setLogin({ ...login, username: event.target.value })} placeholder="Votre nom de famille"/></label>
            <label className="employee-password">Mot de passe<input required autoComplete="current-password" type={showPassword ? "text" : "password"} value={login.password} onChange={(event) => setLogin({ ...login, password: event.target.value })} placeholder="Mot de passe"/><button type="button" onClick={() => setShowPassword((value) => !value)}>{showPassword ? "Masquer" : "Voir"}</button></label>
            {error && <div className="employee-error">{error}</div>}
            <button className="employee-primary" disabled={busy}>{busy ? "Connexion…" : "Se connecter"}</button>
            {!scanValid && <button className="employee-camera-button" type="button" onClick={() => setCameraOpen(true)}>▣ Ouvrir la caméra et scanner</button>}
          </form>
          <small className="employee-default-password">Premier mot de passe : 1234</small>
        </section>
        {camera}
      </main>
    );
  }

  return (
    <main className="employee-page">
      <header className="employee-header"><div><b>BEEF HOUSE</b><span>Espace Employé</span></div><button onClick={logout}>Déconnexion</button></header>
      <section className="employee-shell">
        <div className="employee-welcome"><div><small>COMPTE PERSONNEL</small><h1>{dashboard?.employee.first} {dashboard?.employee.last}</h1><p>{dashboard?.employee.role} · @{dashboard?.employee.username}</p></div><span className={dashboard?.hasOpenArrival ? "working" : "away"}>{dashboard?.hasOpenArrival ? "● Au travail" : "○ Non pointé"}</span></div>
        <section className="employee-hours-total"><button className="employee-month-arrow" type="button" aria-label="Mois précédent" onClick={() => setHoursMonth((month) => moveMonth(month, -1))}>‹</button><div className="employee-hours-icon">◷</div><div className="employee-hours-value"><small>{sharedAccount?'TOTAL BEEF HOUSE + CRABS':'HEURES DU MOIS'}</small><strong>{!activeReport?'Chargement…':sharedAccount?sharedHours?.totalMinutes!=null?duration(sharedHours.totalMinutes):sharedHours?.status==='unavailable'?'Indisponible':'Chargement…':duration(activeReport.totalMinutes)}</strong><p>{monthLabel(hoursMonth)} · services terminés uniquement</p></div><button className="employee-hours-pdf" type="button" disabled={!activeReport || !dashboard?.employee} onClick={() => activeReport && dashboard?.employee && downloadEmployeeHoursPdf(dashboard.employee, activeReport)}>{sharedAccount?'↓ PDF BEEF HOUSE':'↓ Télécharger le PDF'}</button><button className="employee-month-arrow" type="button" aria-label="Mois suivant" disabled={hoursMonth >= currentParisMonth()} onClick={() => setHoursMonth((month) => moveMonth(month, 1))}>›</button></section>
        {sharedAccount&&<section className="employee-shared-hours" aria-label="Heures par restaurant pour le mois sélectionné"><div><small>BEEF HOUSE</small><strong>{activeReport?duration(activeReport.totalMinutes):'Chargement…'}</strong></div><div><small>CRABS</small><strong>{sharedHours?.crabsMinutes!=null?duration(sharedHours.crabsMinutes):sharedHours?.status==='unavailable'?'Indisponible':'Chargement…'}</strong></div><p>{sharedHours?.status==='unavailable'?'Les heures Crabs sont temporairement indisponibles. Le total des deux sera affiché dès leur retour.':'Les heures de chaque restaurant sont calculées selon ses propres règles. Le relevé jour par jour et le PDF ci-dessous concernent BEEF HOUSE.'}</p></section>}
        <details className="employee-hours-detail" key={hoursMonth}><summary>Voir les heures jour par jour · {monthLabel(hoursMonth)}</summary>{activeReport ? <><div className="employee-hours-detail-summary"><span>Matin <b>{duration(activeReport.morningMinutes)}</b></span><span>Soir <b>{duration(activeReport.eveningMinutes)}</b></span><span>Total <b>{duration(activeReport.totalMinutes)}</b></span></div><div className="employee-hours-days">{activeReport.days.map(day => <div className="employee-hours-day" key={day.date}><strong>{new Date(`${day.date}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "UTC" })}</strong><div>{day.shifts.length ? day.shifts.map((shift, index) => <span key={`${shift.start}-${index}`}><b>{shift.service}</b> {shiftTime(shift.start)} - {shift.end ? shiftTime(countedDeparture(shift.end,day.date,dashboard?.employee)) : dashboard?.lastEvent?.type === "Arrivée" && dashboard.lastEvent.timestamp === shift.start ? "en cours" : "départ manquant"}</span>) : <em>Aucun pointage</em>}</div><strong>{day.minutes ? duration(day.minutes) : day.shifts.some(shift => !shift.end) ? day.shifts.some(shift => dashboard?.lastEvent?.type === "Arrivée" && dashboard.lastEvent.timestamp === shift.start) ? "En cours" : "À vérifier" : "--"}</strong></div>)}</div><p className="employee-hours-note">Seuls les services terminés sont comptés. Depuis le 01/11/2026, la fin comptabilisée est plafonnée à minuit, vendredi et dimanche à 00:30, samedi à 01:00. Depuis le 01/11/2026, la cuisine est plafonnée à 01:00 le mardi et le mercredi, sauf exception individuelle. Les départs affichés appliquent ce plafond ; les pointages d’origine sont conservés.</p></> : <p className="employee-hours-note">Chargement du relevé…</p>}</details>
        {message && <div className="employee-success">{message}</div>}
        {error && <div className="employee-error">{error}</div>}
        {scanValid ? (
          <section className="employee-scan-card">
            <div className="scan-approved">✓ QR CODE VALIDÉ</div>
            <h2>{dashboard?.hasOpenArrival ? "Signer mon départ" : "Signer mon arrivée"}</h2>
            <p>Votre identité et l’heure seront vérifiées par le serveur au moment de la validation.</p>
            {dashboard?.punchBlockedReason && <p className="employee-error">{dashboard.punchBlockedReason}</p>}
            <SignaturePad key={scanToken} setValue={setSignature}/>
            <button className="employee-primary" disabled={!signature || busy || Boolean(dashboard?.punchBlockedReason)} onClick={submit}>{busy ? "Enregistrement…" : `Valider mon ${dashboard?.hasOpenArrival ? "départ" : "arrivée"}`}</button>
          </section>
        ) : (
          <section className="employee-scan-card empty-scan">
            <div className="scan-icon" aria-hidden="true"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" focusable="false"><path d="M14.5 4h-5L7.8 7H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3.8L14.5 4Z"/><circle cx="12" cy="13.5" r="3.5"/></svg></div>
            <h2>Scannez le QR du pointage</h2>
            <p>Utilisez directement la caméra ci-dessous et visez le QR affiché dans l’onglet Pointage QR.</p>
            <button className="employee-camera-button" type="button" onClick={() => setCameraOpen(true)}>▣ Accéder à la caméra</button>
            {scanToken && <small>Votre autorisation précédente a expiré. Scannez le nouveau QR.</small>}
          </section>
        )}
        <section className="employee-dashboard-grid">
          <article><h2>Mon prochain planning</h2>{dashboard?.schedule.length ? dashboard.schedule.map((item, index) => <div className="employee-schedule" key={`${item.workDate}-${item.service}-${index}`}><span>{new Date(`${item.workDate}T12:00:00`).toLocaleDateString("fr-FR", { weekday: "long", day: "2-digit", month: "2-digit" })}</span><b>{item.service}</b><strong>{time(item.startMinutes)} – {item.closing ? "FERMETURE" : time(item.endMinutes)}</strong></div>) : <p>Aucun horaire programmé.</p>}</article>
          <article><h2>Mes derniers pointages</h2><p className="employee-hours-note">Départs affichés après application du plafond de fermeture.</p>{dashboard?.history.length ? dashboard.history.slice(0, 8).map((item, index) => <div className="employee-history" key={`${item.timestamp}-${index}`}><span className={item.type === "Arrivée" ? "in" : "out"}>{item.type === "Arrivée" ? "↘" : "↗"}</span><div><b>{item.type} · {item.service}</b><small>{new Date(item.type === "Départ" ? countedDeparture(item.timestamp,item.workDate,dashboard?.employee) : item.timestamp).toLocaleString("fr-FR", { timeZone:"Europe/Paris", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</small></div></div>) : <p>Aucun pointage enregistré.</p>}</article>
        </section>
        <section className="employee-leave-card">
          <div className="employee-leave-heading"><div><small>CONGÉS &amp; ABSENCES</small><h2>Déposer une demande</h2><p>Votre demande restera en attente jusqu’à la décision du Super Admin.</p></div></div>
          <form onSubmit={requestLeave}><label>Du<input required type="date" min={new Date().toLocaleDateString("en-CA")} value={leaveForm.startDate} onChange={event=>setLeaveForm(current=>({...current,startDate:event.target.value,endDate:current.endDate&&current.endDate<event.target.value?event.target.value:current.endDate}))}/></label><label>Au<input required type="date" min={leaveForm.startDate||new Date().toLocaleDateString("en-CA")} value={leaveForm.endDate} onChange={event=>setLeaveForm({...leaveForm,endDate:event.target.value})}/></label><label className="employee-leave-reason">Motif (facultatif)<textarea maxLength={500} value={leaveForm.reason} onChange={event=>setLeaveForm({...leaveForm,reason:event.target.value})} placeholder="Ex. congés annuels, événement familial…"/></label><button className="employee-primary" disabled={leaveBusy||!leaveForm.startDate||!leaveForm.endDate}>{leaveBusy?"Envoi…":"Envoyer la demande"}</button></form>
          <div className="employee-leave-list"><h3>Mes demandes</h3>{dashboard?.leaveRequests?.length?dashboard.leaveRequests.map(item=><div className="employee-leave-row" key={item.id}><div><strong>{new Date(`${item.startDate}T12:00:00`).toLocaleDateString("fr-FR")} → {new Date(`${item.endDate}T12:00:00`).toLocaleDateString("fr-FR")}</strong><small>{item.reason||"Aucun motif indiqué"}</small></div><span className={`leave-status ${item.status}`}>{item.status==="pending"?"En attente":item.status==="approved"?"Validé":item.status==="rejected"?"Refusé":"Annulé"}</span>{item.status==="pending"&&<button type="button" disabled={leaveBusy} onClick={()=>cancelLeave(item.id)}>Annuler</button>}</div>):<p className="employee-leave-empty">Aucune demande de congé.</p>}</div>
        </section>
        <section className="employee-security-card">
          <div className="employee-security-heading"><div><small>SÉCURITÉ DU COMPTE</small><h2>Mot de passe</h2><p>Modifiez votre mot de passe personnel depuis cet appareil.</p></div>{!passwordOpen&&<button type="button" onClick={()=>setPasswordOpen(true)}>Modifier mon mot de passe</button>}</div>
          {passwordOpen&&<form onSubmit={changePassword}><label>Ancien mot de passe<input required autoComplete="current-password" type={passwordVisible?"text":"password"} value={passwordForm.current} onChange={event=>setPasswordForm({...passwordForm,current:event.target.value})}/></label><label>Nouveau mot de passe<input required minLength={4} maxLength={128} autoComplete="new-password" type={passwordVisible?"text":"password"} value={passwordForm.next} onChange={event=>setPasswordForm({...passwordForm,next:event.target.value})}/></label><label>Confirmer le nouveau mot de passe<input required minLength={4} maxLength={128} autoComplete="new-password" type={passwordVisible?"text":"password"} value={passwordForm.confirm} onChange={event=>setPasswordForm({...passwordForm,confirm:event.target.value})}/></label><button className="employee-password-visibility" type="button" onClick={()=>setPasswordVisible(value=>!value)}>{passwordVisible?"Masquer les mots de passe":"Afficher les mots de passe"}</button><div className="employee-security-actions"><button className="employee-primary" disabled={passwordBusy}>{passwordBusy?"Modification…":"Enregistrer le mot de passe"}</button><button type="button" disabled={passwordBusy} onClick={()=>{setPasswordOpen(false);setPasswordVisible(false);setPasswordForm({current:"",next:"",confirm:""})}}>Annuler</button></div></form>}
        </section>
      </section>
      {camera}
    </main>
  );
}
