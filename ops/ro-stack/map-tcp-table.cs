using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Net;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;

// Read-only PID-owned IPv4/IPv6 snapshots, without the NetTCPIP CIM provider.
public static class MapTcpTable {
  public sealed class Row {
    public int OwningProcess, LocalPort, RemotePort;
    public string RemoteAddress, State;
  }
  [DllImport("iphlpapi.dll")]
  static extern uint GetExtendedTcpTable(IntPtr table, ref int size,
    bool ordered, int family, int tableClass, uint reserved);
  static int Port(int value) { return ((value & 255) << 8) | ((value >> 8) & 255); }
  static void ReadFamily(int family, List<Row> rows) {
    int size = 0;
    uint error = GetExtendedTcpTable(IntPtr.Zero, ref size, false, family, 5, 0);
    if (error != 122) throw new Win32Exception((int)error, "MAP_TCP_TABLE_SIZE_FAILED");
    // A growing system table can require a larger buffer. Bound retries and fail closed.
    for (int attempt = 0; attempt < 3; attempt++) {
      int capacity = size;
      IntPtr table = Marshal.AllocHGlobal(capacity);
      try {
        error = GetExtendedTcpTable(table, ref size, false, family, 5, 0);
        if (error == 122) continue;
        if (error != 0) throw new Win32Exception((int)error, "MAP_TCP_TABLE_READ_FAILED");
        int count = Marshal.ReadInt32(table), stride = family == 2 ? 24 : 56;
        if (count < 0 || capacity < 4 || count > (capacity - 4) / stride)
          throw new InvalidOperationException("MAP_TCP_TABLE_INVALID");
        for (int index = 0; index < count; index++) {
          IntPtr row = IntPtr.Add(table, 4 + index * stride);
          int stateOffset = family == 2 ? 0 : 48;
          int state = Marshal.ReadInt32(row, stateOffset);
          // Other states cannot establish readiness or block listener vacancy.
          if (state != 2 && state != 5) continue;
          string remote;
          if (family == 2) {
            remote = new IPAddress((long)(uint)Marshal.ReadInt32(row, 12)).ToString();
          } else {
            byte[] address = new byte[16];
            Marshal.Copy(IntPtr.Add(row, 24), address, 0, address.Length);
            remote = new IPAddress(address, (long)(uint)Marshal.ReadInt32(row, 40)).ToString();
          }
          rows.Add(new Row {
            OwningProcess = Marshal.ReadInt32(row, family == 2 ? 20 : 52),
            LocalPort = Port(Marshal.ReadInt32(row, family == 2 ? 8 : 20)),
            RemotePort = Port(Marshal.ReadInt32(row, family == 2 ? 16 : 44)),
            RemoteAddress = remote, State = ((TcpState)state).ToString()
          });
        }
        return;
      } finally { Marshal.FreeHGlobal(table); }
    }
    throw new InvalidOperationException("MAP_TCP_TABLE_UNSTABLE");
  }
  public static Row[] Read() {
    List<Row> rows = new List<Row>();
    ReadFamily(2, rows);
    ReadFamily(23, rows);
    return rows.ToArray();
  }
}
