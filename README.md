# Locale Expense Projection

A read-only web app that shows whether local church giving covers the bills, lets you try "what if" levers, and ranks which bills get paid first. Data lives in a private Google Sheet; the app is a static page on GitHub Pages. No server, no hosting cost.

```
Google Sheet (data)  <-- treasurer edits here
      ^  read-only, Google sign-in
Static page on GitHub Pages  <-- everyone opens one link
```

The app reads your own Google Sheet; there is no demo mode. Starting data for the church is in `template/`.

## Setup (one time)

### 1. Create the sheet
1. In Google Sheets, create a new spreadsheet in a church-owned Google account.
2. Add six tabs named exactly: `Expenses`, `Participation`, `Settings`, `Exceptions`, `DistrictHelp`, `Scenarios`.
3. Either use **File > Import > Upload** with `template/locale-expense-projection.xlsx` and choose "Replace spreadsheet" (creates all six tabs at once), or import each `template/<Tab>.csv` into its tab with "Replace current sheet". Regenerate with `node scripts/make-template.mjs` then `python3 scripts/make_xlsx.py`.
   The workbook has **dropdowns** for Frequency, Required or optional, Paid from, Late fee type, Late fee repeats monthly and District help Type, **date validation** on every date column (Sheets shows a date picker when you double-click a date cell), and number limits on amounts and percentages, so a typo cannot break the app.
4. Replace the placeholder values with your real data (the $1,000-a-week Participation history and the $500 locale balance are placeholders). Enter percentages and dates as plain numbers and dates (for example `50`, not `50%`).
5. Share the sheet with each person who should see it (Viewer is enough).

### 2. Create the Google sign-in (free, about 10 minutes)
1. Go to <https://console.cloud.google.com>, create a project (for example "Locale Expense Projection").
2. **APIs & Services > Library**: enable **Google Sheets API**.
3. **APIs & Services > OAuth consent screen**: choose External (or Internal for a Workspace domain), fill in app name and your email, and add the scope `.../auth/spreadsheets.readonly`. Under **Test users**, add everyone who will sign in (up to 100 while the app stays in "Testing").
4. **Credentials > Create credentials > OAuth client ID > Web application**. Under **Authorized JavaScript origins** add your site, for example `https://<your-github-user>.github.io` (and `http://localhost:8000` for local testing).
5. Copy the **Client ID** (it is not a secret).

### 3. Point the app at your sheet
Edit `js/config.js`:
- `GOOGLE_CLIENT_ID`: the client ID from step 2.
- `SHEET_ID`: the long ID in the sheet's URL (`docs.google.com/spreadsheets/d/<THIS>/edit`).

The sheet ID and client ID are safe to publish. Access is controlled by who the sheet is shared with.

### 4. Publish
Push the repo to GitHub, then **Settings > Pages > Deploy from a branch > main / root**. Share the `https://<user>.github.io/<repo>/` link. Every push redeploys within about a minute, and users get the new version on their next page load. Sheet changes show up within `REFRESH_SECONDS` (default 60) or on Refresh.

## Sheet reference

**Expenses** (columns are matched by header name, so order does not matter; sort by Priority rank if you like)

| Column | Notes |
|---|---|
| Priority rank | 1 = pay first. Use 2.5 to slot between 2 and 3. Blank = last. Ties: larger late fee first, then earlier due date. |
| Name, Estimated amount | Update the estimate when a bill's typical amount changes. |
| Frequency | weekly, biweekly, monthly, quarterly, semiannual, annual, one-time |
| Next due date | After a bill is paid, advance this to the next due date. **Required** bills without a due date are left out (the app shows a notice). **Optional** bills can leave it blank. |
| Required or optional | `optional` bills have **flexible timing**: their due date is ignored, they show "As funds allow", they are never counted late and never get late fees. The simulation pays one (in rank order) only when doing so still leaves every required bill due in the next 30 days payable on its due date. Use their Priority rank to decide what gets paid first as funds allow. Anything other than `optional` counts as required. |
| Paid from | `locale` (or blank) = paid from the locale fund and counted everywhere. `CFO` = paid from the separate CFO fund: the app lists it in its own "Paid from the CFO fund" table (always shown, even when empty) with its F-10 status, and **leaves it out** of the locale balance, chart, monthly totals and Expenses grid. |
| F-10 submitted / approved date | An approved date is a **standing approval**: reused every period, no waiting. With only a submitted date, payment is held until submitted + 14 days. With neither, the app assumes you submit today (earliest possible approval: today + 14 days) and flags "At risk" once due date minus 14 days has passed. |
| F-10 paid by / reimbursed date | A person's name (for example `Maynard`) with reimbursed date blank = the church still owes that person. `Locale` or `CFO` here are funds, not people: nobody is owed, and `CFO` has the same effect as Paid from = CFO. A one-time expense with a reimbursed date is treated as finished. |
| Late fee type / amount / grace days / repeats monthly | `flat` (dollars) or `percent`. A fee applies once the payment is later than due date + grace days, and repeats every 30 days if "repeats monthly" is yes. |

**Participation** (one row per Sunday): Sunday date, Total given, Givers, Total members, Local %. Leave Local % blank to use the default (2nd and 5th Sundays = 0, others 100); enter e.g. `50` for a split week. Participation % and average per giver are computed by the app.

**Settings** (Setting / Value): `Locale balance`, `Balance as-of date`, and `Baseline window weeks` (13). The older names `Cash on hand` and `Cash as-of date` still work. Average per giver is always computed from the Participation tab, not entered here. Update the locale balance and its date regularly; the projection restarts from it.

**Exceptions**: Date, Local % for *future* known split weeks.

**DistrictHelp**: committed district money (Start date, Amount, Type `one-time` or `monthly`, End date).

**Scenarios**: named lever sets (Participation pct, Avg per giver, Expense cut pct, District help amount/type/start/end). Blank = use the sheet baseline.

## How the projection works
- **Baseline**: last 13 weeks with any local share, each weighted by its Local %. Participation % = givers / members; average per giver = total given / givers. Weekly local income = members x participation x average x Local %.
- **Late bills**: the chart marker and the "First late bill" tile only count a required bill that is paid 7 or more days late, incurs a late fee, or is never paid. A bill paid a few days late with no fee is not flagged there, but its row in the Expenses table says "Covered, paid 5d late".
- **Simulation** (day by day, 52 weeks): income arrives on Sundays; each day, due bills that are F-10-cleared are tried in rank order and paid whenever the locale balance covers them in full. A bill that does not fit is skipped and lower-ranked bills still pay (skip-ahead). Late fees are added at payment time.
- **Chart**: one combo chart for the next 12 whole months. Green bar = income (giving that stays local plus district help), red bar = bills due that month, line = locale balance at the end of the month, calculated as starting balance + income so far - bills due so far, so it goes negative when bills outrun income (the day-by-day payment simulation never overdraws, so it is not used for this line). Bills are grouped by the month they are **due**, so the day a bill is paid does not matter. A red band with a ▼ marks any month where bills are more than income. Offerings that go to district are not counted. "Show as table" lists the same numbers.
- **Levers** (not saved): increase participation, and cut recurring expenses by a percentage. You can also switch individual expenses off and drag them into a different order. Use **Copy ranks** to paste a new order back into the sheet. Average per giver comes from your Participation history, and committed district help comes from the DistrictHelp tab. Levers taken off the screen (district help, payment timing, what-if expense) are listed in `PARKING_LOT.md` and are still supported by the model.
- **Expenses table**: one row for every bill occurrence due in the next 1, 2 (default), 3, 6 or 12 months (a monthly bill appears once per month), in due-date order (optional bills, which have no due date, come last). **Funds** checks each bill on its own due date: is there enough money by then (locale balance plus giving and district help received through that date), after the bills that outrank it and are due by then have taken their share? Not-covered bills are tinted red with how short they are (hover the Funds cell for the numbers), and a summary row at the bottom counts them. **Projected payment** is the date the day-by-day simulation actually pays it, and **Balance after paid** is the locale balance right after that payment. Columns: Rank, On, Expense, Amount, Balance after paid, Due, Projected payment, Funds, F-10 Status (content-sized, with the same gap between each pair). **Drag a row onto another** (top half = just above it, bottom half = just below it): the grid switches to your order, the row sits where you dropped it, the Rank numbers run down the list, and Balance after paid, Projected payment and Funds are recalculated in that order. **Back to due-date order** returns to the calendar view (keeping your ranks), **Undo reorder** restores the sheet ranks, and sheet ranks are never changed: use **Copy ranks** to paste a new order back.
- **Staying signed in**: Google sign-in lasts about an hour. The access token is kept in the browser tab's `sessionStorage` so a page refresh does not ask you to sign in again (it is cleared when the tab closes, and it is read-only access to the sheet). If there is no saved token, the app makes one quiet renewal attempt and only then shows the Sign in button. While open, it renews quietly; if Google needs a click, the data stays on screen with a "session expired" notice.
- **Deploying**: GitHub Pages serves the `main` branch, so changes appear on the live site only after they are merged into `main` (allow a minute or two for Pages to rebuild).
- Projections are computed in the browser and never stored.

## Parking lot
Planned but not built: saving a reordered priority list and edited amounts or F-10 statuses back to the sheet. See `PARKING_LOT.md`.

## Adding a Payments tab later
Data loading goes through `js/data.js` (`TABS`, one parser per tab). A Payments tab (date paid, expense, amount, late fee, due date covered) can be added as another parser and fed into `simulate` to enable cash history and paid/unpaid status.

## Tests
```
node --test tests/model.test.mjs tests/data.test.mjs      # model + parsers
python3 -m http.server 8765 &                              # then, with Chrome:
chrome --headless=new --virtual-time-budget=8000 --dump-dom http://127.0.0.1:8765/tests/smoke.html   # UI smoke test, see #out
```
`tests/smoke.html` also checks there is no sideways scrolling at 390px. `tests/shot.html` renders the app with the church's data for screenshots.

**District help and rent:** the app does not subtract district help from the rent bills. Rent is a bill for its full amount, and district help is income from the DistrictHelp tab, so the monthly totals and balance come out the same.

## How rank is used

Priority rank (1 = most important; use 2.5 to slot between 2 and 3) is the only thing that decides who gets the money when it is tight. It is used in three places:

1. **Day-by-day simulation (Projected payment, the chart's late marker, late fees)**: each day, bills that have come due are tried in rank order and paid if the locale balance covers them in full. A bill that does not fit is skipped and the next one is tried (skip-ahead), so a cheap low-priority bill can be paid while an expensive high-priority one waits. Ties go to the larger late fee, then the earlier due date.
2. **Funds column**: bills are checked in rank order against the money available by each bill's own due date. A bill is covered if the money received through its due date pays for it after the higher-ranked bills due by then; bills due later, and bills that were not covered, take nothing.
3. **Optional bills**: their rank is the order they are paid in "as funds allow", and they are only paid when every required bill due in the next 30 days can still be paid on time.

Rank does **not** change due dates, the monthly income and bills totals, or the chart's bars. The Required or optional label only matters for the "As funds allow" timing above, and CFO-fund expenses are outside all of this.
