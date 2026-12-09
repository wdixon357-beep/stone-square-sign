# Muse Assistant capability coverage

The table records base connector modes. Use `workspace` for each operation's `executionRoute`, existing connector `access`, and `ownerInterfaceRoute`. With owner-saved `commandExecution`, granted approval-mode actions can execute on a specific instruction under the existing office and record rules. With owner-saved `signatureExecution`, the five supported signature actions below can execute through the exact-document engine. Only for an operation marked `owner_interface_on_instruction` may Muse operate the authenticated owner Dashboard browser or native interface on the owner's explicit instruction. This does not change a base mode, grant or business check.

Supported instructed signatures: `documents.sign`, `owner.dispensation-sign`, `owner.minutes-preparer`, `owner.minutes-master`, and `owner.treasury-attest`.

The connection supports exact file uploads, protected document downloads, standing PDF previews and existing report import. Building review includes submission timestamps and overlap evidence. Warden feedback supports an exact return or decline. Email follow-through uses Spark. Building decisions, Warden approval, Report Generator signing and account or signature changes keep their existing owner-interface workflows. Candidate Tracker viewing and editing can use the authenticated owner Tracker interface; the connector has no direct Tracker identity. Grand View remains a separate sign-in. The owner only signs within the authority of his office.

`direct_connector` means a currently granted standing read or preview. `instructed_connector` means the current saved policy permits the exact instruction workflow. `owner_interface_on_instruction` means Muse must use the existing owner interface for the specific instructed work. `grant_required` retains a missing connector grant. `connection_required` describes a disabled, revoked, expired or credential-free connector and does not advertise an active owner-interface route. `owner_approval`, `owner_signature_confirmation`, and `owner_native_review` retain the exact owner step and are not interface-execution routes. For a current connection, an owner-interface descriptor describes the owner's separate authority and requires an explicit instruction for that exact interface action. It never proves that a browser is currently signed in or that any action has been authorized. A connector denial, missing grant or revocation never authorizes an automatic identity switch or browser fallback. Existing policy-off approval and confirmation requirements remain binding.

Before an interface action, verify the current owner account, record, revision, exact action and effects. Preserve unresolved facts, actual-preparer checks and other officers' signatures. Credentials, passkeys, one-time codes and new terms remain owner-controlled. Do not copy owner credentials or reusable signature images into the connector. Verify the saved business record and audit afterward; an interface action has no fabricated connector receipt. Unknown outcomes require verification before any retry. Proposal preparation assigned to Wardens, Secretary correspondence signing and Secretary building attestation remain `outside_owner_authority`.

| Action | Work area | Mode | Boundary |
| --- | --- | --- | --- |
| building.request | Prepare building requests | personal | Use the authenticated owner interface on an explicit instruction to submit the exact request. The service connector cannot submit it. |
| building.view | Review building requests | standing | View request details without retrieving reusable signature images. |
| building.decide | Approve or decline building requests | personal | Open the exact current request in the authenticated owner interface for the required decision. Approval uses the saved signature; a building agreement may also require a separate Secretary attestation. |
| building.decide-ordinary | Decide pending requests without an agreement | approval | With this explicit grant and command execution enabled, execute an exact owner instruction on an eligible request. No new signature is applied. The saved decision and notification evidence are separate. |
| building.approve-standard-agreement | Approve pending requests with a standard accepted agreement | approval | With this grant and command execution enabled, approve the exact request revision and recorded agreement digest on the owner’s instruction. No new signature or attestation is applied. Custom or private agreements remain in owner review. |
| calendar.view | View Lodge Calendar | standing | Read the existing calendar. |
| calendar.manage | Manage Lodge Calendar | approval | Propose exact event additions, changes or removals. |
| reports.create | Prepare reports | approval | Organize supplied material under existing source and spending limits. Signed report access stays personal. |
| minutes.view | View meeting minutes | standing | Read current minutes and historical records through the assistant read projection. |
| minutes.prepare | Prepare and edit minutes | approval | Prepare exact draft changes, preserving source, preparer ownership and confirmations. |
| treasury.view | View treasurer reports | standing | Read reports and their current state. |
| treasury.prepare | Prepare treasurer reports | approval | Propose exact draft work subject to assignment, period and financial checks. The granted preparation scope can preview recovery of posted transactions from the saved statement for the current unsigned draft. Previewing does not save or attest; the assigned preparer's review remains required. |
| treasury.upload | Provide banking records | approval | Provide exact files for an approved operation under the existing upload permission. |
| dues.self | View your dues | standing | Read the owner account’s current dues. |
| dues.ledger | View dues ledger | standing | Read the Lodge ledger and exports. |
| dues.manage | Record dues activity | approval | Propose exact adjustments or reversals; existing evidence rules remain. |
| suggestions.create | Prepare confidential suggestions | approval | Propose an exact confidential submission. |
| documents.status | View dispensations | standing | Read assigned or owner-visible documents, statuses and retained PDFs. |
| owner.dispensation-packet | Review dispensation delivery records | standing | Read the owner-only packet status and supporting PDF. Sending remains a separate Spark workflow. |
| documents.sign | Sign assigned dispensations | personal | Use the exact-document signature workflow or the authenticated owner interface on an explicit signing instruction. |
| candidates.view | View Candidate Tracker | personal | Use the signed-in Dashboard handoff on an explicit instruction, then verify the current Tracker owner account. The connector has no direct Tracker identity. |
| candidates.edit | Edit Candidate Tracker | unavailable | Use the authenticated owner Tracker interface on an explicit instruction. External tracker changes are not exposed through this service identity. |
| proposals.create | Submit personal dispensation proposals | unavailable | Proposal preparation is assigned to Wardens. Owner review is listed separately. |
| signature.manage | Manage your signature | personal | Use the authenticated owner interface for an explicitly instructed signature change. Credentials and reusable signature images must not be copied into the connector. |
| settings.manage | Manage your settings | personal | Use the authenticated owner interface for an explicitly instructed settings change. Sign-in, passkeys, one-time codes and new terms remain owner-controlled. |
| owner.profile | Read owner workspace identity | standing | Read your current name, office and workspace permissions. |
| owner.officers | Review officer access | standing | Read officer, invitation and permission metadata. |
| owner.access | Change officer access | approval | Propose exact office, permission, invitation or revocation changes. |
| owner.activity | Review private activity | standing | Read existing activity and incident metadata without creating synthetic incidents. |
| owner.suggestions | Review confidential suggestions | standing | Read suggestions visible to the owner. |
| owner.suggestion-status | Update suggestion status | approval | Propose a status change on an existing suggestion. |
| owner.agendas | Prepare meeting agendas | approval | Propose exact agenda changes without signing. |
| owner.agendas-view | View meeting agendas | standing | Read private owner agendas and previews. |
| owner.correspondence | Prepare Lodge correspondence | approval | Prepare or return exact drafts. Existing signer assignment and office rules remain. |
| owner.correspondence-view | Review correspondence | standing | Read owner-visible letters and PDFs. |
| owner.correspondence-sign | Sign correspondence | unavailable | Correspondence signing belongs to the assigned Secretary or Assistant Secretary, not the owner. |
| owner.documents | Prepare dispensations | approval | Prepare ordinary document uploads or open an existing pending assignment to both Secretaries with POST /api/documents/:id/offer-to-both. New dispensations must use owner.dispensation-sign at POST /api/dispensations, not a generic PDF upload. |
| owner.dispensation-sign | Create and sign a dispensation | personal | Create an official dispensation using request_signature with POST /api/dispensations. Both Secretaries are assigned automatically; the first signer completes it using his own saved name and mailing address. Follow the current signature delegation settings. |
| owner.record-approval | Record an approval assertion | personal | Record the actual approval evidence through the authenticated owner interface on an explicit instruction. A discussion or proposal is not approval. |
| owner.proposals-view | Review Warden proposals | standing | Read all submitted proposals. |
| owner.proposals-feedback | Return or decline Warden proposals | approval | Send one specific Warden proposal back for changes or decline it under exact authorization. |
| owner.proposals-decide | Decide Warden proposals | personal | Use the authenticated owner interface on an explicit decision instruction for the exact current proposal. Approval creates the document with your saved signature. |
| owner.minutes-preparer | Attest as actual minutes preparer | personal | Only your own draft can reach your preparer attestation. |
| owner.minutes-master | Attest as Worshipful Master | personal | Use the exact-document signature workflow or authenticated owner interface for an explicit instruction on the current submitted minutes and corrections. |
| owner.minutes-lodge-approval | Record Lodge approval of minutes | personal | Record the actual Lodge approval date and evidence through the authenticated owner interface on an explicit instruction. |
| owner.minutes-workflow | Manage minutes workflow | approval | Propose exact distribution markers, reopening or controlled deletion. |
| owner.treasury-attest | Attest to your treasurer report | personal | Only the actual assigned preparer can attest. |
| owner.treasury-access | Manage treasury assignments and access | approval | Propose exact access changes under existing rules. |
| owner.treasury-workflow | Manage treasurer report workflow | approval | Propose exact distribution markers or controlled draft deletion. |
| owner.building-file | File a completed building agreement | personal | Use the authenticated owner interface on an explicit instruction to file the exact current fully executed agreement. |
| owner.building-attest | Secretary building attestation | unavailable | This attestation belongs to the Secretary or Assistant Secretary. |
| owner.building-agreement | Review captured building signatures | personal | Review the captured agreement in the authenticated owner interface on an explicit instruction. Do not extract its reusable signature images into the connector. |
| owner.report-signature | Use owner signature in Report Generator | personal | Use the authenticated owner Report Generator interface on an explicit instruction for the exact report and delivery effects. The connector cannot perform this workflow. |
| owner.received-reports | Review received officer reports | standing | Read existing submitted reports without fabricating a new submission. |
