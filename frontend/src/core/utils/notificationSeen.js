// Facebook-style bell badge: opening the bell marks notifications as "seen",
// so the badge goes to 0. Only notifications that arrive after that are counted.
// (Read / unread state of each notification is not changed.)

const getUserIdFromToken = (token) => {
  try {
    const part = String(token || "").split(".")[1];
    if (!part) return "";
    const payload = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
    return String(payload.id || payload._id || payload.userId || payload.sub || "");
  } catch {
    return "";
  }
};

const storageKey = (scope, token) => `notif_seen_at_${scope}_${getUserIdFromToken(token) || "user"}`;

const timeOf = (n) => new Date(n?.createdAt || n?.sentAt || 0).getTime() || 0;

export const getNotificationSeenAt = (scope, token) => {
  try {
    return Number(localStorage.getItem(storageKey(scope, token))) || 0;
  } catch {
    return 0;
  }
};

// Save "seen up to" = newest notification time (server time, so no clock issues).
export const markNotificationsSeen = (scope, token, notifications = []) => {
  const newest = (notifications || []).reduce((max, n) => Math.max(max, timeOf(n)), 0);
  const seenAt = Math.max(newest, getNotificationSeenAt(scope, token), 1);
  try {
    localStorage.setItem(storageKey(scope, token), String(seenAt));
  } catch {
    /* storage blocked - badge still clears for this session */
  }
  // Other bells of the same section on the page (e.g. header + bottom bar) update too.
  try {
    window.dispatchEvent(new CustomEvent(NOTIFICATION_SEEN_EVENT, { detail: { scope, seenAt } }));
  } catch {
    /* ignore */
  }
  return seenAt;
};

export const NOTIFICATION_SEEN_EVENT = "notifications-seen";

// Never opened before -> show the old count. Otherwise only the new ones.
export const countUnseenNotifications = (notifications = [], seenAt = 0, fallbackCount = 0) => {
  if (!seenAt) return Number(fallbackCount) || 0;
  return (notifications || []).filter((n) => timeOf(n) > seenAt).length;
};
