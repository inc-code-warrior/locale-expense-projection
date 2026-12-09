# Parking lot

Ideas agreed on but deliberately not built yet. The app is read-only for now.

## Write back to the sheet
These need a different Google permission (read/write instead of read-only) and a clear rule for who may edit, so they are grouped as one piece of work.

1. **Save reordered priorities.** After dragging expenses into a new order in the priority list, a **Save order** button writes the new rank numbers to the Priority rank column in the Expenses tab.
2. **Edit expenses in the app, then save.**
   - Let someone change an expense's **amount** to a different amount.
   - Let someone change the **F-10 status** from a dropdown (needs submitting, pending, approved) instead of editing dates in the sheet.
   - A **Save changes** button writes both back to the sheet.

Open questions for later: who is allowed to save (editors only?); what happens if two people edit at once; whether to keep a change log; and how a status choice maps to the F-10 date columns (for example "Pending" sets F-10 submitted to today).

## Levers removed from the screen but still supported by the model
The projection code can still model these, so they can come back if wanted:
- Average per giver slider (average per giver is now always computed from Participation history).
- Help from district as a lever (committed district help still comes from the DistrictHelp tab, and scenarios can still carry it).
- Payment timing (delay a bill N days).
- What-if new expense.

## Other
- Payments tab: record what was actually paid, to show locale balance history and paid/unpaid status.
