/** Small personal settings kept in this browser (localStorage). Nothing here is sent to the server. */

const MOTION_KEY = "atlas.motion";
const NOTIFY_KEY = "atlas.notify";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // storage can be blocked
  }
}
function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* storage can be blocked */
  }
}

/** Word-by-word answers. On unless turned off here (the system's reduced-motion setting also turns it off). */
export const motionOn = () => read(MOTION_KEY) !== "off";
export const setMotion = (on: boolean) => write(MOTION_KEY, on ? null : "off");

/** Browser notification when an answer arrives while this tab is in the background. Off unless turned on. */
export const notifyOn = () => read(NOTIFY_KEY) === "on" && notifySupported() && Notification.permission === "granted";
export const notifySupported = () => typeof window !== "undefined" && "Notification" in window;

export async function setNotify(on: boolean): Promise<"on" | "off" | "denied" | "unsupported"> {
  if (!on) {
    write(NOTIFY_KEY, null);
    return "off";
  }
  if (!notifySupported()) return "unsupported";
  const p = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
  if (p !== "granted") {
    write(NOTIFY_KEY, null);
    return "denied";
  }
  write(NOTIFY_KEY, "on");
  return "on";
}

/** Tell the person an answer is ready, only when the tab is hidden. The text never includes the answer itself. */
export function notifyAnswerReady() {
  if (typeof document === "undefined" || !document.hidden || !notifyOn()) return;
  try {
    const n = new Notification("Atlas", { body: "Your answer is ready.", tag: "atlas-answer" });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    /* some browsers only allow notifications from a service worker */
  }
}

const SYNC_KEY = "atlas.syncChats";
/** Save chats to your account so they follow you to other devices. On unless turned off here. */
export const syncOn = () => read(SYNC_KEY) !== "off";
export const setSync = (on: boolean) => write(SYNC_KEY, on ? null : "off");
