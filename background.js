// Store last security report
const securityReports = new Map();

// get header by name
function getHeader(headers, name) {
  name = name.toLowerCase();
  const h = headers.find(h => h.name.toLowerCase() === name);
  return h ? h.value : null;
}

// track origins we've seen for auto-clean
function trackOrigin(origin) {
  chrome.storage.sync.get(["seenOrigins"], (res) => {
    const seen = new Set(res.seenOrigins || []);
    if (!seen.has(origin)) {
      seen.add(origin);
      chrome.storage.sync.set({ seenOrigins: Array.from(seen) });
    }
  });
}


// Compute grade
function computeGrade(details) {
  const url = new URL(details.url);

  const isHttps = url.protocol === "https:";
  const hsts = getHeader(details.responseHeaders, "strict-transport-security");
  const csp = getHeader(details.responseHeaders, "content-security-policy");
  const referrerPolicy = getHeader(details.responseHeaders, "referrer-policy");
  const xContentTypeOptions = getHeader(details.responseHeaders, "x-content-type-options");
  const permissionsPolicy = getHeader(details.responseHeaders, "permissions-policy");

  let score = 100;
  const reasons = [];

  // HTTPS
  if (isHttps) {
    reasons.push("+ Uses HTTPS");
  } else {
    reasons.push("– Does not use HTTPS");
    score -= 40;
  }

  // HSTS
  if (hsts) {
    reasons.push("+ HSTS header present");
  } else {
    reasons.push("– Missing Strict-Transport-Security (HSTS)");
    score -= 15;
  }

  // CSP
  if (csp) {
    reasons.push("+ Content-Security-Policy present");
  } else {
    reasons.push("– Missing Content-Security-Policy");
    score -= 25;
  }

  // Referrer-Policy
  if (referrerPolicy) {
    reasons.push("+ Referrer-Policy header present");
  } else {
    reasons.push("– Missing Referrer-Policy header");
    score -= 10;
  }

  // X-Content-Type-Options
  if (xContentTypeOptions && xContentTypeOptions.toLowerCase().includes("nosniff")) {
    reasons.push("+ X-Content-Type-Options: nosniff");
  } else {
    reasons.push("– Missing or insecure X-Content-Type-Options (nosniff)");
    score -= 5;
  }

  // Permissions-Policy
  if (permissionsPolicy) {
    reasons.push("+ Permissions-Policy header present");
  } else {
    reasons.push("– Missing Permissions-Policy header");
    score -= 5;
  }

  if (score < 0) score = 0;

  // letter grade
  let grade = "F";
  if (score >= 90) grade = "A";
  else if (score >= 80) grade = "B";
  else if (score >= 70) grade = "C";
  else if (score >= 60) grade = "D";
  else grade = "F";

  return { grade, score, reasons };
}

// Listen for HTTP(S) responses and compute security report
chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    // Only main page loads
    if (details.type !== "main_frame") return;

    try {
      const url = new URL(details.url);
      const origin = url.origin;

      const report = computeGrade(details);
      report.origin = origin;
      report.url = details.url;
      report.timestamp = Date.now();

      securityReports.set(origin, report);

      // remember origin for future auto-clean
      trackOrigin(origin);
    } catch (e) {
      console.error("Error computing grade:", e);
    }
  },
  { urls: ["<all_urls>"] },
  ["responseHeaders"]
);

// get last known report for an origin
function getReportForOrigin(origin) {
  return securityReports.get(origin) || null;
}

// run daily auto-clean on non-whitelisted origins
function runDailyAutoClean() {
  chrome.storage.sync.get(["autoCleanEnabled", "seenOrigins", "whitelist"], (res) => {
    const enabled = !!res.autoCleanEnabled;
    if (!enabled) {
      return;
    }

    const whitelist = res.whitelist || {};
    const origins = res.seenOrigins || [];

    const targets = origins.filter((o) => !whitelist[o]);

    if (targets.length === 0) {
      return;
    }

    const removalOptions = {
      origins: targets
    };

    const dataToRemove = {
      cookies: true,
      cache: true,
      localStorage: true,
      indexedDB: true,
      serviceWorkers: true
    };

    chrome.browsingData.remove(removalOptions, dataToRemove, () => {
      if (chrome.runtime.lastError) {
        console.error("Error in daily auto-clean:", chrome.runtime.lastError.message);
      } else {
        console.log("Daily auto-clean completed for", targets.length, "origins");
      }
    });
  });
}

// For testing autoclean
globalThis.runDailyAutoClean = runDailyAutoClean;


// alarm listener for daily auto-clean
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "dailyAutoClean") {
    runDailyAutoClean();
  }
});

// Handle messages from popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "getSecurityReport") {
    const { origin } = message;
    const report = getReportForOrigin(origin);
    sendResponse({ report });
    return true;
  }

  if (message.type === "setDntEnabled") {
    const { enabled } = message;

    // Store in extension storage
    chrome.storage.sync.set({ dntEnabled: enabled }, () => {
      console.log("DNT setting saved:", enabled);
    });

    // Use privacy API to toggle browser DNT if available
    if (chrome.privacy && chrome.privacy.websites && chrome.privacy.websites.doNotTrackEnabled) {
      chrome.privacy.websites.doNotTrackEnabled.set(
        { value: enabled },
        () => {
          if (chrome.runtime.lastError) {
            console.warn("Failed to set DNT via privacy API:", chrome.runtime.lastError.message);
          } else {
            console.log("DNT privacy setting set to", enabled);
          }
        }
      );
    }

    sendResponse({ ok: true });
    return true;
  }

  if (message.type === "getDntEnabled") {
    chrome.storage.sync.get(["dntEnabled"], (res) => {
      const enabled = !!res.dntEnabled;
      sendResponse({ enabled });
    });
    return true;
  }

  if (message.type === "cleanSiteData") {
    const { origin } = message;
    // Clear for this origin
    const removalOptions = {
      origins: [origin]
    };

    const dataToRemove = {
      cookies: true,
      cache: true,
      localStorage: true,
      indexedDB: true,
      serviceWorkers: true
    };

    chrome.browsingData.remove(removalOptions, dataToRemove, () => {
      if (chrome.runtime.lastError) {
        console.error("Error cleaning data:", chrome.runtime.lastError.message);
        sendResponse({ ok: false, error: chrome.runtime.lastError.message });
      } else {
        console.log("Cleared site data for", origin);
        sendResponse({ ok: true });
      }
    });

    return true;
  }

  // whitelist get/set
  if (message.type === "getWhitelistStatus") {
    const { origin } = message;
    chrome.storage.sync.get(["whitelist"], (res) => {
      const whitelist = res.whitelist || {};
      const whitelisted = !!whitelist[origin];
      sendResponse({ whitelisted });
    });
    return true;
  }

  if (message.type === "setWhitelistStatus") {
    const { origin, whitelisted } = message;
    chrome.storage.sync.get(["whitelist"], (res) => {
      const whitelist = res.whitelist || {};
      if (whitelisted) {
        whitelist[origin] = true;
      } else {
        delete whitelist[origin];
      }
      chrome.storage.sync.set({ whitelist }, () => {
        if (chrome.runtime.lastError) {
          console.error("Error updating whitelist:", chrome.runtime.lastError.message);
          sendResponse({ ok: false, error: chrome.runtime.lastError.message });
        } else {
          console.log("Updated whitelist for", origin, "->", whitelisted);
          sendResponse({ ok: true, whitelisted });
        }
      });
    });
    return true;
  }

  // global auto-clean enabled flag
  if (message.type === "getAutoCleanEnabled") {
    chrome.storage.sync.get(["autoCleanEnabled"], (res) => {
      const enabled = !!res.autoCleanEnabled;
      sendResponse({ enabled });
    });
    return true;
  }

  if (message.type === "setAutoCleanEnabled") {
    const { enabled } = message;
    chrome.storage.sync.set({ autoCleanEnabled: enabled }, () => {
      if (chrome.runtime.lastError) {
        console.error("Error saving autoCleanEnabled:", chrome.runtime.lastError.message);
        sendResponse({ ok: false, error: chrome.runtime.lastError.message });
      } else {
        console.log("autoCleanEnabled set to", enabled);
        sendResponse({ ok: true });
      }
    });
    return true;
  }

  return false;
});

// On install: initialize DNT setting from browser
chrome.runtime.onInstalled.addListener(() => {
  if (chrome.privacy && chrome.privacy.websites && chrome.privacy.websites.doNotTrackEnabled) {
    chrome.privacy.websites.doNotTrackEnabled.get({}, (details) => {
      const current = details.value;
      chrome.storage.sync.set({ dntEnabled: current });
    });
  }

  // create daily alarm (once per day)
  chrome.alarms.create("dailyAutoClean", {
    periodInMinutes: 60 * 24
  });

  // initialize autoCleanEnabled to false
  chrome.storage.sync.get(["autoCleanEnabled"], (res) => {
    if (typeof res.autoCleanEnabled === "undefined") {
      chrome.storage.sync.set({ autoCleanEnabled: false });
    }
  });
});
