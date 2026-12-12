// Service worker. Keeps the toolbar button wired to the side panel, with a popup fallback.
// All Salesforce and provider calls happen in the extension pages, not here.

async function configureAction() {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    try {
      await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
      await chrome.action.setPopup({ popup: "" });
      return;
    } catch (err) {
      console.warn("Side panel unavailable, using the popup.", err);
    }
  }
  await chrome.action.setPopup({ popup: "sidepanel.html?mode=popup" });
}

chrome.runtime.onInstalled.addListener(() => {
  configureAction();
});

chrome.runtime.onStartup.addListener(() => {
  configureAction();
});

configureAction();
