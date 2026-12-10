// Service worker. Adds "Ask Atlas about selection" and hands the text to the popup.
import { PENDING_KEY, prefillFromSelection } from "./lib.js";

const MENU_ID = "atlas-ask-selection";

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: MENU_ID,
    title: "Ask Atlas about selection",
    contexts: ["selection"],
  });
});

chrome.contextMenus.onClicked.addListener(async (info) => {
  if (info.menuItemId !== MENU_ID) return;
  const text = prefillFromSelection(info.selectionText);
  if (!text) return;
  await chrome.storage.session.set({ [PENDING_KEY]: text });
  try {
    await chrome.action.openPopup(); // Chrome and Edge 127+, allowed right after a click
  } catch {
    // The browser refused. Show a badge so the user knows to click the Atlas icon.
    await chrome.action.setBadgeText({ text: "1" });
    await chrome.action.setBadgeBackgroundColor({ color: "#1d4ed8" });
  }
});
