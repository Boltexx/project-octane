--  Decisions over already authenticated and normalized inputs. The Rust host
--  retains responsibility for I/O, signatures, parsing and synchronization.
package Security with SPARK_Mode, Pure is
   type Version is record
      Major, Minor : Natural range 0 .. 255;
      Patch        : Natural range 0 .. 65_535;
   end record;

   function Newer (Current, Candidate : Version) return Boolean
     with Post =>
       Newer'Result =
         (Candidate.Major > Current.Major
          or else (Candidate.Major = Current.Major
                   and then Candidate.Minor > Current.Minor)
          or else (Candidate.Major = Current.Major
                   and then Candidate.Minor = Current.Minor
                   and then Candidate.Patch > Current.Patch));

   function May_Install
     (Current, Candidate : Version;
      Clean_Shutdown, Identity_Matches, MSI_Header : Boolean) return Boolean
     with Post =>
       May_Install'Result =
         (Newer (Current, Candidate) and Clean_Shutdown
          and Identity_Matches and MSI_Header);

   type Focus is (Missing, Same_Profile, Other_Profile);
   type Authority is (No_Window, Invalid_Scope, Authorized);

   function Authorize
     (Window : Focus; Persistent, Quarantined, Supported : Boolean)
      return Authority
     with Post =>
       (Authorize'Result = No_Window) = (Window = Missing)
       and then (Authorize'Result = Authorized) =
         (Window = Same_Profile and Persistent and not Quarantined and Supported);

   --  Existing represents the grant for the exact origin and permission kind.
   type Grant is (Absent, Deny, Allow);
   type Edit is (Unchanged, Create, Update, Delete);

   function Plan_Edit (Existing, Requested : Grant) return Edit
     with Post =>
       (Plan_Edit'Result = Unchanged) = (Existing = Requested)
       and then (Plan_Edit'Result = Create) =
         (Existing = Absent and Requested /= Absent)
       and then (Plan_Edit'Result = Delete) =
         (Existing /= Absent and Requested = Absent)
       and then (Plan_Edit'Result = Update) =
         (Existing /= Absent and Requested /= Absent and Existing /= Requested);

   type Extension_Update is record
      Profile_Matches, Same_Installation, Snapshot_Current : Boolean;
      Store_Only, Publisher_Verified, Review_Required      : Boolean;
      Previous_Publisher_Verified, Previous_Native_Grant  : Boolean;
      Live_Native_Grant, Staged_Native_Grant              : Boolean;
   end record;

   type Action is (Discard, Review, Apply, Apply_With_Native);

   function Decide (E : Extension_Update) return Action
     with Post =>
       (Decide'Result /= Discard) =
         (E.Profile_Matches and E.Same_Installation and E.Snapshot_Current
          and E.Store_Only and E.Publisher_Verified
          and (E.Previous_Native_Grant = E.Live_Native_Grant))
       and then (if Decide'Result /= Discard then
                    (Decide'Result = Review) = E.Review_Required)
       and then (if Decide'Result in Apply | Apply_With_Native then
                    (Decide'Result = Apply_With_Native) =
                      (E.Previous_Publisher_Verified and E.Previous_Native_Grant
                       and E.Live_Native_Grant and E.Staged_Native_Grant));

   --  Three independent example names per domain. An additional permission
   --  cannot be authorized by a host pattern with the same spelling.
   type Grant_Set is mod 2 ** 3;

   function Needs_Review
     (Known : Boolean; Reviewed, Requested, Hosts, Next_Hosts : Grant_Set)
      return Boolean
     with Post =>
       Needs_Review'Result =
         (not Known
          or else (Requested and not Reviewed) /= 0
          or else (Next_Hosts and not Hosts) /= 0);
end Security;
