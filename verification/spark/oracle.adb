with Ada.Integer_Text_IO;
with Ada.Text_IO;
with Security; use Security;

--  Test adapter only. Each line from compare.rs contains one decision and
--  its inputs. Parse a full line before accepting it, fail on bad test data.
procedure Oracle is
   function Evaluate (Line : String) return Natural is
      Last : Natural := Line'First - 1;

      function Read return Natural is
         Value : Natural;
      begin
         Ada.Integer_Text_IO.Get (Line (Last + 1 .. Line'Last), Value, Last);
         return Value;
      end Read;

      function Read_Version return Version is
         Major : constant Natural := Read;
         Minor : constant Natural := Read;
         Patch : constant Natural := Read;
      begin
         return (Major, Minor, Patch);
      end Read_Version;

      function Bit (Flags, Index : Natural) return Boolean is
        ((Flags / 2 ** Index) mod 2 = 1);

      Result : Natural;
   begin
      case Read is
         when 1 =>
            declare
               Current   : constant Version := Read_Version;
               Candidate : constant Version := Read_Version;
               Flags     : constant Natural range 0 .. 7 := Read;
            begin
               Result := Boolean'Pos
                 (May_Install (Current, Candidate, Bit (Flags, 0),
                               Bit (Flags, 1), Bit (Flags, 2)));
            end;
         when 2 =>
            declare
               Window : constant Focus := Focus'Val (Read);
               Flags  : constant Natural range 0 .. 7 := Read;
            begin
               Result := Authority'Pos
                 (Authorize (Window, Bit (Flags, 0), Bit (Flags, 1), Bit (Flags, 2)));
            end;
         when 3 =>
            declare
               Existing  : constant Grant := Grant'Val (Read);
               Requested : constant Grant := Grant'Val (Read);
            begin
               Result := Edit'Pos (Plan_Edit (Existing, Requested));
            end;
         when 4 =>
            declare
               Flags : constant Natural range 0 .. 1023 := Read;
            begin
               Result := Action'Pos (Decide
                 ((Profile_Matches             => Bit (Flags, 0),
                   Same_Installation           => Bit (Flags, 1),
                   Snapshot_Current            => Bit (Flags, 2),
                   Store_Only                  => Bit (Flags, 3),
                   Publisher_Verified          => Bit (Flags, 4),
                   Review_Required             => Bit (Flags, 5),
                   Previous_Publisher_Verified => Bit (Flags, 6),
                   Previous_Native_Grant       => Bit (Flags, 7),
                   Live_Native_Grant           => Bit (Flags, 8),
                   Staged_Native_Grant         => Bit (Flags, 9))));
            end;
         when 5 =>
            declare
               Known      : constant Boolean := Boolean'Val (Read);
               Reviewed   : constant Grant_Set := Grant_Set (Read);
               Requested  : constant Grant_Set := Grant_Set (Read);
               Hosts      : constant Grant_Set := Grant_Set (Read);
               Next_Hosts : constant Grant_Set := Grant_Set (Read);
            begin
               Result := Boolean'Pos
                 (Needs_Review (Known, Reviewed, Requested, Hosts, Next_Hosts));
            end;
         when others => raise Constraint_Error with "unknown decision";
      end case;
      if Last /= Line'Last then
         raise Constraint_Error with "trailing input";
      end if;
      return Result;
   end Evaluate;
begin
   while not Ada.Text_IO.End_Of_File loop
      Ada.Text_IO.Put_Line
        ((1 => Character'Val (Character'Pos ('0') + Evaluate (Ada.Text_IO.Get_Line))));
   end loop;
end Oracle;
