function getActiveTab(callback) {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    callback(tabs[0]);
  });
}

function setStatus(text) {
  const statusEl = document.getElementById("status");
  statusEl.textContent = text || "";
}

function renderReport(origin, report) {
  const siteEl = document.getElementById("site");
  const gradeEl = document.getElementById("grade");
  const reasonsEl = document.getElementById("reasons");
  const scoreTextEl = document.getElementById("scoreText");
  const noDataMsgEl = document.getElementById("noDataMsg");

  siteEl.textContent = origin || "(unknown site)";

  reasonsEl.innerHTML = "";
  if (!report) {
    gradeEl.textContent = "–";
    scoreTextEl.textContent = "";
    noDataMsgEl.style.display = "block";
    return;
  }

  noDataMsgEl.style.display = "none";
  gradeEl.textContent = report.grade;
  scoreTextEl.textContent = `Score: ${report.score}/100`;

  (report.reasons || []).forEach((r) => {
    const li = document.createElement("li");
    li.textContent = r;
    reasonsEl.appendChild(li);
  });
}

document.addEventListener("DOMContentLoaded", () => {
  const dntToggle = document.getElementById("dntToggle");
  const cleanBtn = document.getElementById("cleanBtn");
  const whitelistToggle = document.getElementById("whitelistToggle");
  const autoCleanToggle = document.getElementById("autoCleanToggle");

  // Get active tab + origin
  getActiveTab((tab) => {
    if (!tab || !tab.url) {
      renderReport(null, null);
      return;
    }

    const url = new URL(tab.url);
    const origin = url.origin;

    // Show site
    renderReport(origin, null); // initially null

    // Get security report from background
    chrome.runtime.sendMessage(
      { type: "getSecurityReport", origin },
      (response) => {
        if (chrome.runtime.lastError) {
          console.warn("Error getting report:", chrome.runtime.lastError.message);
          renderReport(origin, null);
          return;
        }
        const report = response ? response.report : null;
        renderReport(origin, report);
      }
    );

    // Clean site data button
    cleanBtn.addEventListener("click", () => {
      setStatus("Cleaning site data...");
      chrome.runtime.sendMessage(
        { type: "cleanSiteData", origin },
        (response) => {
          if (chrome.runtime.lastError) {
            setStatus("Error cleaning data.");
            console.error("Error:", chrome.runtime.lastError.message);
            return;
          }
          if (response && response.ok) {
            setStatus("Site data cleaned.");
          } else {
            setStatus("Failed to clean data.");
          }
        }
      );
    });

    // initialize whitelist toggle for this origin
    chrome.runtime.sendMessage(
      { type: "getWhitelistStatus", origin },
      (response) => {
        if (chrome.runtime.lastError) {
          console.warn("Error getting whitelist:", chrome.runtime.lastError.message);
          return;
        }
        if (response) {
          whitelistToggle.checked = !!response.whitelisted;
        }
      }
    );

    // handle whitelist toggle changes
    whitelistToggle.addEventListener("change", () => {
      const whitelisted = whitelistToggle.checked;
      setStatus(whitelisted ? "Whitelisting site..." : "Removing from whitelist...");
      chrome.runtime.sendMessage(
        { type: "setWhitelistStatus", origin, whitelisted },
        (response) => {
          if (chrome.runtime.lastError) {
            console.warn("Error setting whitelist:", chrome.runtime.lastError.message);
            setStatus("Failed to update whitelist.");
            return;
          }
          if (response && response.ok) {
            setStatus(
              whitelisted
                ? "Site added to whitelist."
                : "Site removed from whitelist."
            );
          } else {
            setStatus("Failed to update whitelist.");
          }
        }
      );
    });
  });

  // Initialize DNT toggle
  chrome.runtime.sendMessage({ type: "getDntEnabled" }, (response) => {
    if (response) {
      dntToggle.checked = !!response.enabled;
    }
  });

  // When user toggles DNT
  dntToggle.addEventListener("change", () => {
    const enabled = dntToggle.checked;
    setStatus("Updating Do-Not-Track...");
    chrome.runtime.sendMessage(
      { type: "setDntEnabled", enabled },
      (response) => {
        if (chrome.runtime.lastError) {
          console.warn("Error setting DNT:", chrome.runtime.lastError.message);
          setStatus("Failed to update DNT.");
          return;
        }
        if (response && response.ok) {
          setStatus(`Do-Not-Track ${enabled ? "enabled" : "disabled"}.`);
        } else {
          setStatus("Failed to update DNT.");
        }
      }
    );
  });

  // initialize global auto-clean toggle
  chrome.runtime.sendMessage({ type: "getAutoCleanEnabled" }, (response) => {
    if (chrome.runtime.lastError) {
      console.warn("Error getting autoCleanEnabled:", chrome.runtime.lastError.message);
      return;
    }
    if (response) {
      autoCleanToggle.checked = !!response.enabled;
    }
  });

  // handle auto-clean toggle changes
  autoCleanToggle.addEventListener("change", () => {
    const enabled = autoCleanToggle.checked;
    setStatus(
      enabled ? "Enabling daily auto-clean..." : "Disabling daily auto-clean..."
    );
    chrome.runtime.sendMessage(
      { type: "setAutoCleanEnabled", enabled },
      (response) => {
        if (chrome.runtime.lastError) {
          console.warn("Error setting autoCleanEnabled:", chrome.runtime.lastError.message);
          setStatus("Failed to update auto-clean setting.");
          return;
        }
        if (response && response.ok) {
          setStatus(
            enabled
              ? "Daily auto-clean enabled for non-whitelisted sites."
              : "Daily auto-clean disabled."
          );
        } else {
          setStatus("Failed to update auto-clean setting.");
        }
      }
    );
  });
});
