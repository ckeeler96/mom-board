// Runs before anything is drawn, so a dark board never flashes white and a holiday is there from the start.
// src/theme.ts has the full version, and asks this file which holiday it is.

/** The holiday on a day, or null. Worked out here, so nothing is ever looked up. */
window.holidayOn = function (when) {
  var y = when.getFullYear(), day = function (m, d) { return Math.round(Date.UTC(y, m - 1, d) / 864e5); };
  var weekday = function (n) { return (n + 4) % 7; }; // 0 is Sunday
  var now = day(when.getMonth() + 1, when.getDate());
  var during = function (from, to) { return now >= from && now <= to; };
  // Easter Sunday, by the usual (Gregorian) reckoning
  var a = y % 19, b = Math.floor(y / 100), c = y % 100, h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  var l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
  var easter = day(Math.floor(n / 31), (n % 31) + 1);
  var thanksgiving = day(11, 22) + (4 - weekday(day(11, 22)) + 7) % 7; // the fourth Thursday
  var advent = day(11, 27) + (7 - weekday(day(11, 27))) % 7; // the fourth Sunday before Christmas
  if (now >= day(12, 31) || now === day(1, 1)) return "newyear";
  if (during(day(2, 7), day(2, 14))) return "valentine";
  if (during(easter - 7, easter - 1)) return "holyweek";
  if (during(easter, easter + 7)) return "easter";
  if (during(day(7, 1), day(7, 4))) return "july4";
  if (during(thanksgiving - 4, thanksgiving + 2)) return "thanksgiving";
  if (during(advent, day(12, 30))) return "christmas";
  return null;
};

(function () {
  var page = document.documentElement.dataset, saved = function (key) { try { return localStorage.getItem(key); } catch (e) { return null; } };
  var mode = saved("look-mode"), holiday = saved("look-holidays") === "off" ? null : window.holidayOn(new Date());
  page.theme = holiday || saved("look") || "cardinal";
  page.bg = holiday ? "" : saved("look-background") || "";
  page.mode = mode === "light" || mode === "dark" ? mode : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
})();
