package body Security with SPARK_Mode is
   --  Rank covers the entire 8.8.16 Windows Installer version domain.
   subtype Version_Rank is Long_Long_Integer range 0 .. 2 ** 32 - 1;

   function Rank (V : Version) return Version_Rank is
     (Version_Rank (V.Major) * 2 ** 24
      + Version_Rank (V.Minor) * 2 ** 16 + Version_Rank (V.Patch));

   function Newer (Current, Candidate : Version) return Boolean is
     (Rank (Candidate) > Rank (Current));

   function May_Install
     (Current, Candidate : Version;
      Clean_Shutdown, Identity_Matches, MSI_Header : Boolean) return Boolean
   is
   begin
      if not Clean_Shutdown or not Identity_Matches or not MSI_Header then
         return False;
      end if;
      return Newer (Current, Candidate);
   end May_Install;

   function Authorize
     (Window : Focus; Persistent, Quarantined, Supported : Boolean)
      return Authority
   is
   begin
      case Window is
         when Missing => return No_Window;
         when Other_Profile => return Invalid_Scope;
         when Same_Profile =>
            if Quarantined or not Persistent or not Supported then
               return Invalid_Scope;
            end if;
            return Authorized;
      end case;
   end Authorize;

   function Plan_Edit (Existing, Requested : Grant) return Edit is
   begin
      if Requested = Existing then
         return Unchanged;
      elsif Existing = Absent then
         return Create;
      elsif Requested = Absent then
         return Delete;
      else
         return Update;
      end if;
   end Plan_Edit;

   function Decide (E : Extension_Update) return Action is
   begin
      if not E.Profile_Matches or not E.Same_Installation
        or not E.Snapshot_Current or not E.Store_Only or not E.Publisher_Verified
        or E.Previous_Native_Grant /= E.Live_Native_Grant
      then
         return Discard;
      elsif E.Review_Required then
         return Review;
      elsif E.Previous_Publisher_Verified and E.Live_Native_Grant
        and E.Staged_Native_Grant
      then
         return Apply_With_Native;
      else
         return Apply;
      end if;
   end Decide;

   function Needs_Review
     (Known : Boolean; Reviewed, Requested, Hosts, Next_Hosts : Grant_Set)
      return Boolean
   is (not Known or else (Requested or Reviewed) /= Reviewed
       or else (Next_Hosts or Hosts) /= Hosts);
end Security;
