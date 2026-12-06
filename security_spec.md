# Security Specification & Payload-First TDD

## 1. Data Invariants
1. **User PII Isolation**: Public user profiles (`/users/{userId}`) contain only `uid`, `displayName`, `photoURL`, `createdAt`, and `updatedAt`. Email PII is isolated in `/users/{userId}/private/info` and readable only by the owner or verified admin.
2. **Exam & Question Integrity**: Only verified admins (`request.auth.token.email == 'rajdlewiix03@gmail.com' && email_verified == true` or listed in `/admins`) can create, edit, publish, or delete `/exams`, `/questions`, and `/topics`. Every question document must reference an existing parent `/exams/{examId}` document at creation time.
3. **Immutable Ownership & Timestamps**: `createdBy`, `createdAt`, `examId`, and `userId` are immutable after creation. All `createdAt`, `updatedAt`, and `submittedAt` timestamps must equal `request.time`.
4. **Attempt Terminal State Locking**: Student attempts (`/attempts/{attemptId}`) are created with `status == 'completed'`, `userId == request.auth.uid`, and `submittedAt == request.time`. Once submitted, attempts cannot be modified by students.
5. **Bounded Payloads & Query Enforcement**: All list queries on `/exams`, `/questions`, and `/topics` evaluate `resource.data.published == true` (or admin), and `/attempts` evaluates `resource.data.userId == request.auth.uid` (or admin). All strings and arrays enforce explicit upper bounds.

## 2. Adversarial Payloads ("Dirty Dozen")
1. **Privilege Escalation on User Profile**: Creating `/users/{uid}` with an injected `role: "admin"` or `isAdmin: true` ghost field -> Rejected by `keys().hasOnly(...)`.
2. **Email Spoofing Admin Bypass**: Authenticating with an unverified token (`email_verified: false`) claiming admin email to write `/exams/{examId}` -> Rejected by `isVerifiedUser()`.
3. **PII Scraping**: Authenticated non-owner reading `/users/{otherUid}/private/info` -> Rejected by `isOwner(userId) || isAdmin()`.
4. **Orphan Question Injection**: Creating `/questions/{qId}` with a non-existent `examId` -> Rejected by `exists(/databases/$(database)/documents/exams/$(incoming().examId))`.
5. **Unpublished Exam Scraping**: Non-admin running a `list` query on `/exams` without `where('published', '==', true)` -> Rejected by `resource.data.published == true`.
6. **Cross-User Attempt Reading**: Authenticated student reading `/attempts/{otherAttemptId}` where `userId != request.auth.uid` -> Rejected by `existing().userId == request.auth.uid`.
7. **Attempt Score Tampering (Post-Submit Update)**: Student updating `/attempts/{myAttemptId}` to raise `score` after submission -> Rejected by terminal state lock (`allow update: if isAdmin()`).
8. **Attempt Identity Spoofing**: Student creating `/attempts/{id}` with `userId: "other_uid"` -> Rejected by `data.userId == request.auth.uid`.
9. **Client Timestamp Backdating**: Creating `/exams/{id}` with a fabricated past `createdAt` -> Rejected by `incoming().createdAt == request.time`.
10. **ID Poisoning / Resource Exhaustion**: Writing `/questions/{1500_char_id}` -> Rejected by `isValidId()` (`size() <= 128 && matches('^[a-zA-Z0-9_\\-]+$')`).
11. **Malformed Options Array**: Writing `/questions/{id}` with 3 options or non-string option elements -> Rejected by `optionsEn.size() == 4` and per-element string/size checks.
12. **Shadow Field Injection on Update**: Updating `/exams/{id}` with an extra `verifiedByOfficial: true` field -> Rejected by `affectedKeys().hasOnly(...)` and `isValidExam()`.
