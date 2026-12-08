# Product Requirements Document (PRD)

## Online Meeting & Learning Platform

  -----------------------------------------------------------------------
  Field                               Details
  ----------------------------------- -----------------------------------
  Product                             Private Online Meeting & Learning
                                      Platform

  Document                            Product Requirements Document

  Version                             1.0

  Status                              Draft for client and engineering
                                      review

  Platforms                           Web, Android, iOS

  Primary roles                       Student/Participant, Instructor,
                                      Administrator

  Registration                        Phone number with OTP verification

  Meeting capacity target             100--150 participants per meeting,
                                      subject to validation
  -----------------------------------------------------------------------

------------------------------------------------------------------------

## 1. Product Overview

The product is a private, company-managed online meeting and learning
platform. It enables instructors to conduct online classes, training
sessions, presentations, and meetings with students or invited
participants.

The platform will provide a familiar online meeting experience while
giving the company control over accounts, courses/groups, meeting
access, participants, and administration.

Users will be able to access the platform through: - A web application
in a supported browser. - A mobile application for Android and iOS.

The mobile application is not mandatory for meeting attendance. Users
with an approved account should be able to join supported meetings
through the web experience.

A meeting link is a convenient route to a meeting, not an access
credential by itself. The platform must authenticate the user and verify
their permission before granting entry.

## 2. Product Vision and Goals

### 2.1 Vision

Provide the company with its own secure, easy-to-use online meeting
platform for classes, training, and group communication.

### 2.2 Product goals

1.  Enable students to join approved meetings from web, Android, and
    iOS.
2.  Give instructors the tools to create, schedule, host, and moderate
    meetings.
3.  Give administrators centralized control over accounts, courses,
    groups, instructors, devices, and platform activity.
4.  Provide reliable real-time audio, video, screen sharing, and meeting
    participation.
5.  Record attendance and important administrative activity.
6.  Protect meetings from unauthorized access, including people who
    receive a forwarded meeting link.
7.  Provide a consistent product experience across web and mobile while
    adapting each interface to its platform.

### 2.3 Success criteria

The product should be considered successful when: - Approved users can
authenticate with a verified phone number. - Users can only access
courses and meetings permitted for their account. - Instructors can
create instant and scheduled meetings. - Authorized participants can
join meetings on web and mobile. - Core meeting functions work on
supported platforms. - Instructors can manage participants and end
meetings. - Attendance records are captured and available to authorized
users. - Administrators can manage users, courses/groups, access, and
relevant activity. - The platform passes agreed security, compatibility,
and load tests, including the agreed 100--150 participant meeting
profile.

Numeric service-level targets, adoption targets, and latency targets
must be agreed before release; they are not defined in the initial
proposal.

## 3. Target Users and Roles

### 3.1 Student / Participant

Students use the platform to: - Verify their phone number and access an
approved account. - Sign in securely. - View courses/groups and meetings
they are permitted to attend. - Join instant or scheduled meetings
through the app or a web link. - Use camera and microphone when
permitted. - View an instructor's presentation or shared screen. - Send
meeting-wide chat messages. - Send private messages only if this feature
is approved and enabled. - Raise a hand and use reactions if enabled. -
View meeting information, notifications, and attendance history where
permitted.

### 3.2 Instructor

Instructors use the platform to: - Create an instant meeting. - Schedule
a meeting for a future date and time. - Associate meetings with an
assigned course, batch, or group. - Select eligible participants where
supported by the access model. - Share a meeting link with intended
students. - Start, manage, and end meetings. - Control their microphone,
camera, and screen sharing. - View the participant list. - Mute or
remove participants. - Restrict who can use a microphone, camera, or
screen sharing. - Manage a waiting room and admit participants if
enabled. - Lock a meeting where permitted. - View attendance for
meetings they are authorized to manage.

### 3.3 Administrator

Administrators have platform-level management responsibilities. They use
the platform to: - Create, update, activate, suspend, and deactivate
student and instructor accounts. - Register or invite users using phone
numbers. - Organize students into courses, batches, or groups. - Assign
instructors to relevant courses or groups. - View and manage meetings
across the platform. - Manage account and meeting access. - Review and
revoke registered devices/sessions according to the approved policy. -
Review attendance information. - Review important activity and audit
records. - Manage platform-wide settings and role permissions.

## 4. Product Scope

### 4.1 In scope for the proposed core product

-   Phone-number-based authentication and OTP verification.
-   Company-controlled account approval/activation.
-   Role-based access for students, instructors, and administrators.
-   Student, instructor, and administrator areas.
-   Course, batch, and group management.
-   Instant and scheduled meetings.
-   Meeting access through authenticated web and mobile experiences.
-   Audio and video communication.
-   Screen sharing and presentation viewing.
-   Meeting participant list.
-   Meeting-wide chat.
-   Raise hand and reactions, subject to final scope confirmation.
-   Instructor moderation controls.
-   Attendance tracking.
-   Notifications for relevant meeting and account events.
-   Device/session management, subject to the final device policy.
-   Administrative activity records.
-   Support for a target of 100--150 participants in one meeting,
    subject to performance testing.

### 4.2 Optional / pending client approval

These items must not be treated as committed scope until confirmed: -
Meeting recording and playback. - Downloadable attendance reports. -
Co-instructors or co-hosts. - Waiting room for all meetings or
configurable waiting rooms. - Private participant-to-participant chat. -
Course announcements and learning materials. - Advanced meeting
analytics. - Email notifications. - Integration with existing student,
course, or payment systems.

### 4.3 Out of scope unless separately approved

-   Payments and subscriptions.
-   Public, unrestricted registration.
-   Full learning management features such as quizzes, grading,
    certificates, and assignment submission.
-   AI transcription, summaries, or AI meeting assistants.
-   Recording and playback before recording policy is approved.
-   Public social profiles or open discovery of users.
-   Third-party calendar integrations.

## 5. User Journeys

### 5.1 Account activation and sign-in

1.  An administrator creates or invites a user using their phone number,
    unless self-registration is later approved.
2.  The user opens the web or mobile application.
3.  The user enters their phone number.
4.  The platform sends a one-time verification code through the
    configured SMS/authentication provider.
5.  The user enters the code.
6.  The platform verifies the code and checks the account's approval and
    status.
7.  If the account is active, the user is signed in and routed to the
    correct role-based area.
8.  If the account is pending, suspended, or inactive, access is denied
    with an appropriate explanation.

### 5.2 Student joins a scheduled meeting

1.  The student signs in.
2.  The student opens their dashboard or meetings area.
3.  The student selects an upcoming meeting they are authorized to
    attend.
4.  The student reviews meeting details.
5.  The student opens the meeting.
6.  The platform checks account status, meeting status, course/group
    access, and meeting restrictions.
7.  The student enters the waiting room if enabled, otherwise joins
    directly.
8.  The student joins with camera and microphone behavior determined by
    the meeting policy and device permissions.
9.  Attendance is recorded.
10. The student can participate using the enabled meeting features.
11. On leaving or disconnecting, attendance is updated.

### 5.3 Student joins from a shared link

1.  The student opens a shared meeting link.
2.  If the mobile app is installed and supported app links are
    configured, the link may open the app; otherwise it opens the web
    experience.
3.  The user signs in or verifies their identity if not already
    authenticated.
4.  The backend checks whether the account is approved and authorized
    for the meeting.
5.  The user joins or receives a clear access-denied/pending/waiting
    state.

Forwarding the link to an unauthorized person must not grant access.

### 5.4 Instructor creates an instant meeting

1.  The instructor signs in.
2.  The instructor selects the create/start meeting action.
3.  The instructor enters required meeting information and selects an
    eligible course/group if applicable.
4.  The backend verifies the instructor's assignment and permission.
5.  The meeting is created and marked live according to the meeting
    lifecycle.
6.  The instructor receives a shareable meeting link.
7.  Eligible students can open the link or meeting listing and
    request/join access.

### 5.5 Instructor schedules a meeting

1.  The instructor opens the schedule area.
2.  The instructor enters title, date, start time, end time or duration,
    and course/group.
3.  The platform validates the schedule.
4.  The meeting is saved and displayed to authorized participants.
5.  Relevant reminders are sent according to notification settings.
6.  The instructor can update or cancel the meeting, with affected
    participants notified where configured.

### 5.6 Instructor moderates a meeting

1.  The instructor opens the participant list.
2.  The instructor selects a participant.
3.  The instructor chooses an available moderation action, such as mute,
    remove, or restrict publishing.
4.  The platform verifies the instructor's authority and applies the
    action through the meeting service.
5.  The affected participant receives the appropriate meeting state.
6.  Relevant moderation activity is recorded where required.

### 5.7 Administrator manages users and courses

1.  The administrator signs in.
2.  The administrator opens the relevant management area.
3.  The administrator creates or updates a user, course, group,
    enrollment, or instructor assignment.
4.  The backend validates permissions and relationships.
5.  Changes are saved and relevant audit records are created.
6.  Affected users see updated access and meeting information.

## 6. Functional Requirements

Priority definitions: - **P0 --- Must have:** Required for the first
usable production release. - **P1 --- Should have:** Important, but may
follow the core release if agreed. - **P2 --- Optional:** Requires
explicit scope approval.

### 6.1 Authentication and account management

  -------------------------------------------------------------------------
  ID                      Requirement               Priority
  ----------------------- ------------------------- -----------------------
  AUTH-01                 Users must authenticate   P0
                          using a phone number.     

  AUTH-02                 The platform must verify  P0
                          phone ownership using an  
                          OTP or approved phone     
                          verification flow.        

  AUTH-03                 Phone numbers must be     P0
                          normalized and stored     
                          consistently.             

  AUTH-04                 Only                      P0
                          company-approved/active   
                          accounts may access       
                          protected platform        
                          features.                 

  AUTH-05                 The platform must support P0
                          secure sign-in, sign-out, 
                          and session revocation.   

  AUTH-06                 The platform must show an P0
                          appropriate state for     
                          pending, suspended,       
                          deactivated, or           
                          unrecognized accounts.    

  AUTH-07                 Administrators must be    P0
                          able to create, update,   
                          activate, suspend, and    
                          deactivate accounts.      

  AUTH-08                 OTP expiry, resend        P0
                          cooldown, attempt limits, 
                          and rate limits must be   
                          enforced.                 

  AUTH-09                 Account recovery and      P1
                          phone-number change must  
                          use a secure verified     
                          process.                  

  AUTH-10                 Self-registration may be  TBD
                          supported only if         
                          approved by the client.   
  -------------------------------------------------------------------------

### 6.2 Roles and permissions

  -----------------------------------------------------------------------
  ID                      Requirement             Priority
  ----------------------- ----------------------- -----------------------
  RBAC-01                 The platform must       P0
                          support Student,        
                          Instructor, and         
                          Administrator roles.    

  RBAC-02                 Protected actions must  P0
                          be authorized by the    
                          backend.                

  RBAC-03                 Instructor access must  P0
                          be limited to assigned  
                          courses/groups and      
                          relevant meetings.      

  RBAC-04                 Students must only see  P0
                          and join permitted      
                          courses/groups and      
                          meetings.               

  RBAC-05                 Administrators must     P0
                          have platform-level     
                          management permissions. 

  RBAC-06                 UI visibility must not  P0
                          be treated as an        
                          authorization           
                          mechanism.              
  -----------------------------------------------------------------------

### 6.3 Student experience

  -----------------------------------------------------------------------
  ID                      Requirement             Priority
  ----------------------- ----------------------- -----------------------
  STU-01                  Students must be able   P0
                          to view their profile   
                          and account status.     

  STU-02                  Students must be able   P0
                          to view courses/groups  
                          to which they are       
                          enrolled.               

  STU-03                  Students must be able   P0
                          to view upcoming        
                          meetings they are       
                          permitted to attend.    

  STU-04                  Students must be able   P0
                          to open a meeting from  
                          the app or a supported  
                          web link.               

  STU-05                  Students must be able   P0
                          to join an authorized   
                          meeting after access    
                          checks pass.            

  STU-06                  Students must be able   P0
                          to view meeting details 
                          and relevant notices.   

  STU-07                  Students must be able   P1
                          to view attendance      
                          history if enabled by   
                          the final permission    
                          policy.                 

  STU-08                  Students may use raise  P1
                          hand and reactions when 
                          enabled for the         
                          meeting.                

  STU-09                  Students may send       TBD
                          private messages only   
                          if the client approves  
                          the feature.            
  -----------------------------------------------------------------------

### 6.4 Instructor experience

  -----------------------------------------------------------------------
  ID                      Requirement             Priority
  ----------------------- ----------------------- -----------------------
  INS-01                  Instructors must be     P0
                          able to create instant  
                          meetings.               

  INS-02                  Instructors must be     P0
                          able to schedule future 
                          meetings.               

  INS-03                  Instructors must only   P0
                          create/manage meetings  
                          within their assigned   
                          scope.                  

  INS-04                  Instructors must be     P0
                          able to start, end,     
                          update, and cancel      
                          permitted meetings.     

  INS-05                  Instructors must be     P0
                          able to share a meeting 
                          link.                   

  INS-06                  Instructors must be     P0
                          able to view meeting    
                          participants.           

  INS-07                  Instructors must be     P0
                          able to mute or remove  
                          participants where      
                          permitted.              

  INS-08                  Instructors must be     P0
                          able to control who may 
                          publish audio/video or  
                          share a screen, subject 
                          to provider capability. 

  INS-09                  Instructors must be     P0
                          able to view attendance 
                          for meetings they       
                          manage.                 

  INS-10                  Instructors may manage  P1
                          a waiting room where    
                          enabled.                

  INS-11                  Instructors may lock a  P1
                          meeting and end it for  
                          all participants.       

  INS-12                  Co-host functionality   P2
                          is optional and         
                          requires approval.      
  -----------------------------------------------------------------------

### 6.5 Administrator experience

  -----------------------------------------------------------------------
  ID                      Requirement             Priority
  ----------------------- ----------------------- -----------------------
  ADM-01                  Administrators must be  P0
                          able to create and      
                          manage                  
                          student/instructor      
                          accounts.               

  ADM-02                  Administrators must be  P0
                          able to organize        
                          students into courses,  
                          batches, or groups.     

  ADM-03                  Administrators must be  P0
                          able to assign          
                          instructors to          
                          courses/groups.         

  ADM-04                  Administrators must be  P0
                          able to suspend or      
                          deactivate accounts.    

  ADM-05                  Administrators must be  P0
                          able to view and manage 
                          platform meetings.      

  ADM-06                  Administrators must be  P0
                          able to review          
                          attendance information. 

  ADM-07                  Administrators must be  P0
                          able to review          
                          important               
                          activity/audit records. 

  ADM-08                  Administrators must be  P1
                          able to review and      
                          revoke devices/sessions 
                          according to approved   
                          policy.                 

  ADM-09                  Administrators must be  P1
                          able to manage platform 
                          settings and            
                          permissions.            

  ADM-10                  Downloadable attendance P2
                          reports are optional    
                          pending approval.       
  -----------------------------------------------------------------------

### 6.6 Meeting room

  -------------------------------------------------------------------------
  ID                      Requirement               Priority
  ----------------------- ------------------------- -----------------------
  MTG-01                  The platform must support P0
                          audio and video meetings. 

  MTG-02                  Users must be able to     P0
                          enable/disable their      
                          microphone and camera     
                          where permitted.          

  MTG-03                  Users must be able to     P1
                          preview/check camera and  
                          microphone before joining 
                          where supported.          

  MTG-04                  Instructors must be able  P0
                          to share their screen or  
                          supported content.        

  MTG-05                  Participants must be able P0
                          to view shared content.   

  MTG-06                  The meeting room must     P0
                          show a participant list.  

  MTG-07                  The meeting room must     P0
                          support meeting-wide text 
                          chat.                     

  MTG-08                  Private chat is optional  TBD
                          and requires approval.    

  MTG-09                  The meeting room should   P0
                          show                      
                          connection/reconnection   
                          states.                   

  MTG-10                  The meeting room should   P0
                          support active-speaker or 
                          instructor-focused        
                          layouts.                  

  MTG-11                  Raise hand and reactions  P1
                          may be enabled.           

  MTG-12                  Meeting recording is      P2
                          excluded until separately 
                          approved.                 
  -------------------------------------------------------------------------

### 6.7 Meeting access and moderation

  -----------------------------------------------------------------------
  ID                      Requirement             Priority
  ----------------------- ----------------------- -----------------------
  ACCESS-01               Meeting links must not  P0
                          bypass authentication   
                          or account approval.    

  ACCESS-02               The backend must verify P0
                          course/group and        
                          meeting-level access    
                          before issuing meeting  
                          credentials.            

  ACCESS-03               Meeting credentials     P0
                          must be short-lived and 
                          least-privilege.        

  ACCESS-04               Unauthorized users must P0
                          receive an appropriate  
                          denial state.           

  ACCESS-05               Instructors must be     P0
                          able to remove          
                          participants where      
                          permitted.              

  ACCESS-06               The platform must       P1
                          prevent a               
                          removed/banned          
                          participant from        
                          rejoining when an       
                          authorized restriction  
                          is applied.             

  ACCESS-07               Waiting room and        P1
                          admission controls must 
                          be configurable if      
                          included.               

  ACCESS-08               Meeting lock and        P1
                          end-for-all controls    
                          should be available to  
                          authorized hosts.       
  -----------------------------------------------------------------------

### 6.8 Scheduling and notifications

  ------------------------------------------------------------------------
  ID                      Requirement              Priority
  ----------------------- ------------------------ -----------------------
  SCH-01                  Authorized               P0
                          instructors/admins must  
                          be able to create        
                          instant meetings.        

  SCH-02                  Authorized               P0
                          instructors/admins must  
                          be able to schedule      
                          future meetings.         

  SCH-03                  Scheduled meetings must  P0
                          be visible to eligible   
                          participants.            

  SCH-04                  Authorized users must be P0
                          able to update or cancel 
                          meetings.                

  SCH-05                  The platform should send P1
                          reminders before         
                          meetings according to    
                          configured policy.       

  SCH-06                  Relevant users should be P1
                          notified of meeting      
                          changes/cancellations.   

  SCH-07                  Push notifications       P1
                          should support Android   
                          and iOS.                 

  SCH-08                  SMS/email notification   TBD
                          channels require         
                          separate provider and    
                          scope approval.          
  ------------------------------------------------------------------------

### 6.9 Attendance and records

  -----------------------------------------------------------------------
  ID                      Requirement             Priority
  ----------------------- ----------------------- -----------------------
  ATT-01                  The platform must       P0
                          record meeting title,   
                          instructor,             
                          course/group, date, and 
                          time.                   

  ATT-02                  The platform must       P0
                          record participant join 
                          and leave times.        

  ATT-03                  The platform must       P0
                          calculate total         
                          attendance duration.    

  ATT-04                  The platform should     P1
                          record participant      
                          removals where          
                          supported.              

  ATT-05                  Attendance records must P0
                          be visible only to      
                          authorized              
                          instructors/admins and  
                          the participant if      
                          approved.               

  ATT-06                  Duplicate join/leave    P0
                          events must not create  
                          duplicate attendance    
                          records.                

  ATT-07                  Attendance must handle  P0
                          reconnects and multiple 
                          join segments           
                          consistently.           

  ATT-08                  Downloadable attendance P2
                          reports are optional    
                          pending approval.       
  -----------------------------------------------------------------------

### 6.10 Device and session management

  ------------------------------------------------------------------------
  ID                      Requirement              Priority
  ----------------------- ------------------------ -----------------------
  DEV-01                  The platform must track  P1
                          relevant active          
                          sessions/devices.        

  DEV-02                  Administrators should be P1
                          able to review and       
                          revoke sessions/devices. 

  DEV-03                  A secure                 P1
                          device-change/recovery   
                          process must be defined. 

  DEV-04                  A one-device restriction TBD
                          must not be enforced     
                          until the client         
                          confirms whether it      
                          applies to mobile        
                          devices only or all      
                          web/mobile sessions.     
  ------------------------------------------------------------------------

## 7. Information Architecture and Screens

The following is the proposed screen inventory. Exact navigation and
screen layouts may be refined during design.

### 7.1 Shared screens

-   Splash/loading screen.
-   Phone number entry.
-   OTP verification.
-   Account pending/approval state.
-   Account suspended/deactivated state.
-   Permission and device error states.
-   Notifications.
-   Profile.
-   Settings.
-   Help/support.
-   Sign out confirmation.

### 7.2 Student mobile screens

-   Student home/dashboard.
-   Upcoming meetings.
-   Meeting details.
-   Join meeting / link entry.
-   Pre-join device check.
-   Live meeting room.
-   Participant list.
-   Meeting chat.
-   Courses/groups.
-   Attendance history, if approved.
-   Profile and settings.

### 7.3 Instructor mobile screens

-   Instructor dashboard.
-   Assigned courses/groups.
-   Meeting list and calendar.
-   Create instant meeting.
-   Schedule meeting.
-   Meeting details and share link.
-   Pre-join setup.
-   Live meeting room.
-   Participant management.
-   Waiting room, if enabled.
-   Attendance view.
-   Profile/settings.

### 7.4 Administrator web screens

-   Admin dashboard.
-   User management.
-   Create/invite user.
-   User details and status.
-   Course management.
-   Batch/group management.
-   Enrollment management.
-   Instructor assignments.
-   Platform meeting list/details.
-   Attendance records.
-   Device/session management.
-   Audit/activity logs.
-   Platform settings.

The generated visual mockup is a visual direction reference, not a final
screen specification. It shows a dark green/teal interface with mint
accents, rounded surfaces, and a student-focused mobile flow. The mockup
includes splash, phone login, OTP, student dashboard, join meeting, live
meeting, participants, chat, schedule, and profile concepts. The visual
mockup does not establish additional product requirements such as a
weekly progress score; such elements require product approval before
implementation.

## 8. Design and Experience Direction

### 8.1 Visual direction

Use the supplied visual reference as the starting point: - Deep green
and dark teal foundations. - Mint/light-green accent color for primary
actions and active states. - Soft gradients and subtle depth. - Rounded
cards and controls. - High-contrast readable typography. - Clean, modern
meeting controls. - Consistent visual language across web and mobile.

The supplied palette reference includes these colors: - `#051F20` -
`#0B2B26` - `#163832` - `#235347` - `#8EB69B` - `#DAF1DE`

These are reference colors, not a final locked design system. Validate
contrast and accessibility before use.

### 8.2 UX principles

-   Keep joining a meeting simple and predictable.
-   Make meeting status and connection quality visible.
-   Make microphone, camera, screen share, chat, and leave controls easy
    to locate.
-   Clearly distinguish destructive actions such as remove participant
    and end meeting.
-   Provide clear loading, empty, error, offline, and permission-denied
    states.
-   Adapt layouts to mobile and desktop rather than forcing identical
    layouts.
-   Do not use placeholder content or non-functional controls in
    production screens.

## 9. Non-Functional Requirements

### 9.1 Performance

-   The system must be designed and tested for a target of 100--150
    participants in a single meeting.
-   The platform should prioritize instructor/shared content rather than
    attempting to render every participant video at full quality
    simultaneously.
-   Media quality should adapt to network conditions where supported by
    the meeting provider.
-   Users should be able to recover from temporary network interruptions
    where supported.
-   API and dashboard performance targets must be agreed and measured
    before production sign-off.
-   Test single-room capacity and multiple concurrent rooms separately.

### 9.2 Reliability and availability

-   Meeting joining, authentication, and core management flows must
    handle service failures gracefully.
-   The UI must show actionable error and retry states.
-   Database backups and restore procedures must be established.
-   Background reminder jobs must be retryable and idempotent.
-   Provider outages or connection failures must not cause the
    application to falsely report successful meeting entry.

### 9.3 Security

-   All production traffic must use HTTPS.
-   OTP and authentication endpoints must be rate-limited.
-   Sessions/tokens must be stored securely.
-   Role and resource authorization must be enforced by the backend.
-   Meeting tokens must be short-lived and least-privilege.
-   Provider credentials must remain server-side.
-   Webhooks must be authenticated and replay-protected.
-   Sensitive information must be redacted from logs.
-   Important account, device, and moderation actions must be auditable.
-   Account suspension must prevent future access and invalidate/revoke
    relevant sessions.
-   A forwarded meeting link must not grant unauthorized access.

### 9.4 Privacy

-   Collect only information required to operate the platform.
-   Restrict access to attendance and audit records by role.
-   Define retention and deletion rules with the client.
-   Do not enable recording until consent, access, retention, and
    applicable legal requirements are approved.
-   Publish appropriate privacy information for mobile app stores and
    web users.

### 9.5 Compatibility

-   Support current agreed versions of major desktop and mobile
    browsers.
-   Support the agreed Android and iOS OS versions.
-   Validate camera, microphone, and screen-sharing capabilities
    separately for web, Android, and iOS.
-   Document any platform-specific limitations.

### 9.6 Accessibility

-   Maintain readable text and sufficient contrast.
-   Provide labels for interactive controls.
-   Support keyboard navigation for web.
-   Use adequate touch target sizes on mobile.
-   Do not rely on color alone to communicate meeting state or errors.

## 10. Analytics and Audit

The platform should capture operational events needed for administration
and support, including: - Account created, activated, suspended, or
deactivated. - Phone verification outcomes without recording OTP
values. - Session/device registration and revocation. - Meeting created,
updated, cancelled, started, and ended. - Participant joined, left, or
was removed. - Moderation actions. - Course/group and enrollment
changes. - Instructor assignment changes.

Audit records should include actor, action, target, timestamp, and safe
contextual metadata. Avoid storing secrets or unnecessary personal data.

Product analytics beyond operational records require client approval and
an agreed privacy policy.

## 11. Integrations and Dependencies

  ------------------------------------------------------------------------
  Integration             Purpose                  Status
  ----------------------- ------------------------ -----------------------
  Phone OTP/SMS provider  Verify phone ownership   Provider selection
                                                   required

  LiveKit                 Audio/video/screen       Provisional provider
                          sharing                  choice

  Firebase Cloud          Push notifications       Proposed
  Messaging / APNs                                 

  PostgreSQL hosting      Application database     Hosting selection
                                                   required

  Redis                   Caching/queues/scaling   Conditional
                          if needed                

  S3-compatible storage   Files or future          Conditional
                          recordings               

  Error monitoring        Production diagnostics   Provider selection
                                                   required
  ------------------------------------------------------------------------

The team must verify current SDK support, provider pricing, supported
regions, platform-specific limitations, and applicable terms before
production commitment.

## 12. Acceptance Criteria

### 12.1 Authentication

-   A user can request and verify an OTP for a valid phone number.
-   Expired, incorrect, reused, and excessive OTP attempts are rejected.
-   An unapproved or suspended account cannot access protected features.
-   Successful sign-in routes the user to the correct role experience.
-   Logout/revocation prevents reuse of the revoked session.

### 12.2 Access control

-   A student cannot access a meeting for a course/group they are not
    enrolled in or otherwise authorized for.
-   A forwarded meeting link does not bypass authentication or
    authorization.
-   An instructor cannot manage a meeting outside their assigned scope.
-   An administrator can manage platform-level users and courses.
-   Unauthorized API calls are rejected even if a user manually calls
    the endpoint.

### 12.3 Meetings

-   An authorized instructor can create and start an instant meeting.
-   An authorized instructor can schedule, update, and cancel a meeting.
-   An authorized student can join from supported web and mobile
    clients.
-   Unauthorized users cannot obtain valid meeting credentials.
-   Audio, video, screen sharing, and chat work according to the
    supported platform matrix.
-   Users receive a clear indication of connection and permission
    failures.

### 12.4 Moderation

-   An authorized instructor can view participants and apply permitted
    moderation actions.
-   A removed participant cannot rejoin when a ban/restriction has been
    applied.
-   Unauthorized participants cannot perform instructor/admin actions.

### 12.5 Attendance

-   Join and leave events are recorded.
-   Reconnects are handled without duplicate or incorrect attendance
    records.
-   Duration is calculated from recorded attendance intervals.
-   Only authorized roles can view the relevant attendance data.

### 12.6 Performance

-   The agreed test profile for 100--150 participants is executed.
-   Results document concurrent publishers, subscribers, screen sharing,
    room count, device mix, network conditions, and observed media
    quality.
-   The client approves the tested capacity profile before the platform
    is advertised as supporting it.

## 13. Release Plan

### Release 1 --- Core platform

-   Phone OTP authentication and approved accounts.
-   Role-based access.
-   Student, instructor, and administrator areas.
-   Course/group and enrollment management.
-   Instant and scheduled meetings.
-   LiveKit web and mobile meeting integration.
-   Core audio/video and screen sharing.
-   Participant list and meeting-wide chat.
-   Basic instructor moderation.
-   Attendance tracking.
-   Core push notifications.
-   Essential audit records.

### Release 1.1 --- Operational improvements

-   Waiting room and advanced meeting controls if not in Release 1.
-   Device/session management based on confirmed policy.
-   Attendance export if approved.
-   Improved analytics and administrative reporting.
-   Additional notification channels.

### Future releases --- Optional scope

-   Meeting recording and playback.
-   Co-hosts.
-   Course announcements and learning materials.
-   Private chat.
-   Advanced analytics.
-   External system integrations.

Final release boundaries must be confirmed with the client.

## 14. Risks and Mitigations

  -----------------------------------------------------------------------
  Risk                    Impact                  Mitigation
  ----------------------- ----------------------- -----------------------
  Meeting SDK does not    Meeting functionality   Validate Flutter, web,
  support a required      may be incomplete on a  Android, and iOS SDK
  mobile feature          platform                support with a working
                                                  proof of concept before
                                                  full implementation

  100--150 participant    Capacity and cost may   Agree on camera
  target is not clearly   be underestimated       publisher count,
  defined                                         concurrent rooms, and
                                                  expected usage; load
                                                  test the profile

  SMS delivery is         Users may be unable to  Compare providers and
  unreliable or costly in sign in                 test real delivery
  target regions                                  before committing

  One-device rule         Legitimate users may be Define whether
  conflicts with browser  blocked                 restriction applies to
  access                                          mobile only or all
                                                  sessions

  Client requirements     Rework and schedule     Approve scope, change
  change during           impact                  process, and release
  implementation                                  boundaries

  Meeting links are       Unauthorized access     Require authenticated
  treated as sufficient                           backend authorization
  authentication                                  and short-lived meeting
                                                  tokens

  Recording is added      Privacy and legal       Keep recording disabled
  without policy          exposure                until policy and
                                                  consent are approved

  Poor network conditions Interrupted meetings    Test reconnection and
                                                  adaptive media behavior
                                                  on realistic networks
  -----------------------------------------------------------------------

## 15. Open Questions Requiring Client Approval

The following questions must be answered before the affected features
are finalized:

1.  **Account creation:** Will administrators create/invite all
    accounts, or can students self-register and wait for approval?
2.  **Phone region:** Is the platform limited to Bangladesh phone
    numbers or should it support international numbers?
3.  **OTP provider:** Which SMS/authentication provider and budget are
    approved?
4.  **Device restriction:** Does one registered device mean one mobile
    device, or one active session across web and mobile?
5.  **Meeting capacity:** Of 100--150 participants, how many are
    expected to publish camera video simultaneously?
6.  **Concurrent rooms:** How many meetings may run at the same time?
7.  **Meeting provider:** Is LiveKit Cloud approved, or does the client
    require self-hosting?
8.  **Chat:** Is meeting-wide chat sufficient, or is private messaging
    required?
9.  **Waiting room:** Is it required for every meeting or optional per
    meeting?
10. **Recording:** Is recording excluded from the first release?
11. **Notifications:** Are push notifications sufficient, or are
    SMS/email reminders also required?
12. **Attendance:** What is the attendance policy for late joins,
    temporary disconnects, and reconnects?
13. **Time zones:** Is the platform Bangladesh-time-only or must it
    support multiple time zones?
14. **Browser support:** Which desktop and mobile browsers are required?
15. **Data retention:** How long should attendance and audit records be
    retained?
16. **Admin roles:** Will there be multiple administrator permission
    levels?
17. **Branding:** Are the supplied green/mint colors and mockup approved
    as the product design direction?
18. **Hosting ownership:** Who owns and pays for hosting, SMS, meeting
    infrastructure, storage, and monitoring?

## 16. Relationship to Technical Specification

This PRD defines product goals, users, scope, workflows, functional
requirements, user experience, and acceptance criteria.

The separate `techspec.md` defines the proposed technical architecture
and implementation constraints, including: - Flutter mobile
application. - Next.js web application. - Express.js backend. -
PostgreSQL and Prisma. - LiveKit meeting infrastructure,
provisionally. - Authentication/session architecture. - API design. -
Deployment, testing, and security implementation.

If the PRD and technical specification appear to conflict, Claude Code
must identify the conflict and ask for clarification rather than
silently choosing one.

## 17. Instructions for Engineering and Claude Code

-   Treat P0 requirements as the core release baseline.
-   Do not implement P1/P2/TBD features as committed scope without
    approval.
-   Read both `PRD.md` and `techspec.md` before implementation.
-   Keep the implementation aligned with approved user journeys and
    acceptance criteria.
-   Do not invent screens, roles, permissions, or business rules.
-   Use real backend integration; do not leave production flows backed
    by mock data.
-   Build and test in small phases.
-   Validate third-party SDK capabilities against current official
    documentation.
-   Document decisions and unresolved questions.
-   Update this PRD only when product requirements are explicitly
    changed and approved.

------------------------------------------------------------------------

**Document status:** Draft. Client confirmation is required for the open
questions and optional features before final scope and delivery
estimates are locked.
