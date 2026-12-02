# Stone Square dashboard reliability review

December 1, 2026 · Web and native client review

The dashboard and database responded on release 1.28.45. Twenty authenticated reads succeeded across sign-in, Dashboard Activity, Meeting Minutes, Treasurer Reports, Correspondence, officer reports, Agenda Creator, Check Orders, Building Requests, Lodge Calendar, Dues Ledger, archives and generation status. Building availability and Lodge Calendar both reported that the external calendar feed address could not be found. The dashboard still showed standing meetings and saved building requests.

Recent Activity records included three older rejected minutes-generation results and a later cluster of connection errors from background requests. The affected reads worked during this audit. The three generation errors predated the current source-recovery release and were retained as evidence.

## Confirmed defects and permanent changes

| Area | What failed | Change and regression coverage |
| --- | --- | --- |
| Correspondence | A partial new letter could disappear on refresh. Edits made during a save could lose their unsaved indicator. A stale web tab could overwrite a newer revision. | Preserve the current editor state and honor the submitted revision on updates. Exercise mid-save typing, incomplete letters and conflicting saves. |
| Building Requests | If a submission reached the portal but its response was lost, reloading could lose the original request identity. A failed portal reply could also leave officers unsure whether their decision was saved. | Restore the pending submission in the same account and tab, and reuse the original request identity only when the officer explicitly retries. Report safe read failures separately from unconfirmed writes, and direct officers to refresh before taking another action. |
| Historical archives | Some punctuation in saved titles made a PDF download fail while setting its filename. | Provide a compatible download filename and preserve the full Unicode title for capable browsers. Compare downloaded bytes to the retained PDF in the regression test. |
| Dashboard Activity | Connection failures on background routes could show under whatever workspace was open, including Report Generator, obscuring the affected feature. | Categorize known routes on write and when reading earlier history. Preserve original historical rows and recovery timestamps. |
| Production monitoring | The billing suspension produced HTTP 503 responses and the monitor attempted a restart that Render refused. | Detect Render's suspension response before attempting a restart and point the operator to service and billing status. Test both the suspension path and ordinary automatic recovery. |
| Mac source | Typing in Agenda Creator could create a false error when an outdated preview was canceled. Home review alerts could replace an open Minutes or Treasury draft. | Treat canceled preview requests as expected for Agenda only, and keep unsaved edits protected when opening Home alerts. Preserve genuine errors and existing signature checks. |

## Open dependencies

- The Building Requests external calendar feed needs a verified replacement from the Secretary's calendar. The live dashboard identifies its fallback. Treat external availability as incomplete until the replacement is tested.
- An approved building request can still lack a requester-email receipt. The separate decision portal has a manual send action for authorized officers. Automated checks verify the notification workflow without sending to actual recipients.
- The native Mac changes require a separate signed release. Apple Developer ID signing and notarization were unavailable on the release Mac during this review.
- Some retained connection incidents have no originating server exception. The observed reads later succeeded. The audit preserved those records and did not assign an unverified cause or manually close them.

This audit used existing records for read checks only and test records to exercise edits, approvals and signatures. It did not change or send any official Lodge record.
