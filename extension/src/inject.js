// Runs in the page's own context at document_start. While the automation is
// running, it stops ASP.NET "Saved successfully" alert()/confirm() popups from
// blocking the page so the next form can load automatically.
(function () {
  function running() {
    try {
      return localStorage.getItem("qecRunning") === "1";
    } catch (e) {
      return false;
    }
  }
  const realAlert = window.alert;
  const realConfirm = window.confirm;
  window.alert = function (m) {
    if (running()) return;
    return realAlert.call(window, m);
  };
  window.confirm = function (m) {
    if (running()) return true;
    return realConfirm.call(window, m);
  };
})();
