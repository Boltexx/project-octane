// Minimal parent/child inventory used by the Windows browser benchmark.
// No administrator privileges, command lines or WMI service required.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;
namespace OctaneMetrics {
    public static class ProcessTree {
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct Entry {
            public uint size, usage, pid;
            public UIntPtr heap;
            public uint module, threads, parent;
            public int priority;
            public uint flags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
            public string name;
        }
        [DllImport("kernel32.dll",SetLastError=true)]
        static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
        [DllImport("kernel32.dll",SetLastError=true)]
        static extern bool Process32FirstW(IntPtr snapshot, ref Entry entry);
        [DllImport("kernel32.dll",SetLastError=true)]
        static extern bool Process32NextW(IntPtr snapshot, ref Entry entry);
        [DllImport("kernel32.dll")]
        static extern bool CloseHandle(IntPtr handle);

        public static Dictionary<int,List<int>> Children() {
            var result = new Dictionary<int,List<int>>();
            var h = CreateToolhelp32Snapshot(2, 0);
            if (h == new IntPtr(-1)) throw new Win32Exception();
            try {
                var e = new Entry();
                e.size = (uint)Marshal.SizeOf(typeof(Entry));
                if (!Process32FirstW(h, ref e)) throw new Win32Exception();
                do {
                    List<int> list;
                    if (!result.TryGetValue((int)e.parent, out list))
                        result[(int)e.parent] = list = new List<int>();
                    list.Add((int)e.pid);
                } while (Process32NextW(h, ref e));
                if (Marshal.GetLastWin32Error() != 18) throw new Win32Exception();
            } finally { CloseHandle(h); }
            return result;
        }
    }
}
