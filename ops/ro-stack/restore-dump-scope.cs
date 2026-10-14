// Compiled by restore-tables.ps1 (Add-Type, C# 5). Strict scope check for a mysqldump file.
// Every line is tokenized once, left to right, the way the mysql client reads it (backtick identifiers,
// quoted strings with escapes, comments, numbers, words, punctuation). The token stream must then match
// a statement shape that mysqldump itself writes. Anything else is refused before the client starts.
using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;

public sealed class RestoreDumpScope
{
  private struct Tok { public char Kind; public string Text; }

  private const RegexOptions Opt = RegexOptions.CultureInvariant;
  private const string Name = "[A-Za-z0-9_]+";
  private const string SetWord = "@{0,2}[A-Za-z_][A-Za-z0-9_.]*";
  private const string SetAssign = SetWord + " = (?:" + SetWord + "|<S>|(?:- )?<N>)";
  private static readonly Regex SandboxRx = new Regex(@"\A/\*M?!999999\\- enable the sandbox mode \*/ ?\z", Opt);
  private static readonly Regex VersionRx = new Regex(@"\A/\*M?![0-9]{5,6} +(.*?) *\*/;?\z", Opt);
  private static readonly Regex SetRx = new Regex(@"\ASET (?:NAMES [A-Za-z0-9]+|" + SetAssign + "(?: , " + SetAssign + ")*) ;\\z", Opt);
  private static readonly Regex SetForbiddenRx = new Regex("password|global|backslash|ansi|user", Opt | RegexOptions.IgnoreCase);
  private static readonly Regex SetStringRx = new Regex(@"\A[A-Za-z0-9_+:,\- ]*\z", Opt);
  private static readonly Regex AlterRx = new Regex(@"\AALTER TABLE <I> (?:DISABLE|ENABLE) KEYS\z", Opt);
  private static readonly Regex DropRx = new Regex(@"\ADROP TABLE IF EXISTS <I> ;\z", Opt);
  private static readonly Regex LockRx = new Regex(@"\ALOCK TABLES <I> WRITE ;\z", Opt);
  private static readonly Regex CreateRx = new Regex(@"\ACREATE TABLE <I> \(\z", Opt);
  private static readonly Regex InsertHeadRx = new Regex(@"\AINSERT INTO <I> VALUES(?: \(.*)?\z", Opt);
  private static readonly Regex CloseRx = new Regex(
    @"\A\) ENGINE = " + Name + @"(?: (?:(?:AUTO_INCREMENT|PAGE_CHECKSUM|TRANSACTIONAL|CHECKSUM|DELAY_KEY_WRITE|KEY_BLOCK_SIZE|STATS_PERSISTENT|STATS_AUTO_RECALC) = <N>" +
    "|(?:DEFAULT )?CHARSET = " + Name + "|COLLATE = " + Name + "|ROW_FORMAT = " + Name + @"|COMMENT = <S>))* ;\z", Opt);

  private readonly HashSet<string> allowed = new HashSet<string>(StringComparer.Ordinal);
  private readonly HashSet<string> created = new HashSet<string>(StringComparer.Ordinal);
  private int state;   // 0 statements, 1 inside CREATE TABLE, 2 inside INSERT rows
  private int depth;

  public static bool Validate(string path, string[] tables)
  {
    RestoreDumpScope scope = new RestoreDumpScope();
    foreach (string table in tables) scope.allowed.Add(table);
    try
    {
      using (StreamReader reader = new StreamReader(path, new UTF8Encoding(false, true), false))
      {
        StringBuilder line = new StringBuilder();
        char[] buffer = new char[65536];
        int count;
        while ((count = reader.Read(buffer, 0, buffer.Length)) > 0)
        {
          for (int k = 0; k < count; k++)
          {
            char c = buffer[k];
            if (c != '\n') { line.Append(c); continue; }
            if (line.Length > 0 && line[line.Length - 1] == '\r') line.Length--;
            if (!scope.ProcessLine(line.ToString())) return false;
            line.Length = 0;
          }
        }
        // A last line without newline keeps any trailing CR, which the control check refuses.
        if (line.Length > 0 && !scope.ProcessLine(line.ToString())) return false;
      }
    }
    catch (ArgumentException) { return false; }   // invalid UTF-8
    if (scope.state != 0) return false;
    foreach (string table in tables) if (!scope.created.Contains(table)) return false;
    return true;
  }

  private bool ProcessLine(string line)
  {
    foreach (char c in line) if ((c < 0x20 && c != '\t') || c == 0x7f) return false;
    List<Tok> tokens;
    if (state == 1) return TableLine(line);
    if (state == 2)
    {
      if (!Tokenize(line, out tokens)) return false;
      return Rows(tokens, 0);
    }
    if (line.Length == 0) return true;
    if (line.StartsWith("--", StringComparison.Ordinal)) return (line.Length == 2 || line[2] == ' ') && line.IndexOf('\\') < 0;
    if (line == "COMMIT;" || SandboxRx.IsMatch(line)) return true;
    if (line.StartsWith("/*", StringComparison.Ordinal))
    {
      Match m = VersionRx.Match(line);
      if (!m.Success) return false;
      string body = m.Groups[1].Value;
      if (body.Contains("*/") || body.Contains("/*")) return false;
      if (!Tokenize(body, out tokens)) return false;
      string inner = Shape(tokens);
      if (inner.StartsWith("SET ", StringComparison.Ordinal)) return SetStatement(line, tokens, inner + " ;");
      return AlterRx.IsMatch(inner) && Listed(tokens);
    }
    if (!Tokenize(line, out tokens)) return false;
    string shape = Shape(tokens);
    if (shape.StartsWith("SET ", StringComparison.Ordinal)) return SetStatement(line, tokens, shape);
    if (shape == "UNLOCK TABLES ;") return true;
    if (DropRx.IsMatch(shape) || LockRx.IsMatch(shape)) return Listed(tokens);
    if (CreateRx.IsMatch(shape))
    {
      if (!Listed(tokens)) return false;
      created.Add(FirstIdentifier(tokens));
      state = 1;
      depth = 1;
      return true;
    }
    if (InsertHeadRx.IsMatch(shape))
    {
      if (!Listed(tokens)) return false;
      state = 2;
      return tokens.Count == 4 ? true : Rows(tokens, 4);
    }
    return false;
  }

  private bool TableLine(string line)
  {
    List<Tok> tokens;
    if (!Tokenize(line, out tokens)) return false;
    if (line.StartsWith(")", StringComparison.Ordinal))
    {
      // Only mysqldump's own closing form; nothing else may follow the column list.
      if (depth != 1 || !CloseRx.IsMatch(Shape(tokens))) return false;
      state = 0;
      return true;
    }
    if (!line.StartsWith("  ", StringComparison.Ordinal)) return false;
    foreach (Tok t in tokens)
    {
      if (t.Kind == 'P')
      {
        if (t.Text == "(") depth++;
        else if (t.Text == ")") { depth--; if (depth < 1) return false; }
        else if (t.Text == ";") return false;
      }
      else if (t.Kind == 'W' && string.Equals(t.Text, "SELECT", StringComparison.OrdinalIgnoreCase)) return false;
    }
    return true;
  }

  private bool SetStatement(string line, List<Tok> tokens, string shape)
  {
    if (!SetRx.IsMatch(shape) || SetForbiddenRx.IsMatch(line)) return false;
    foreach (Tok t in tokens) if (t.Kind == 'S' && !SetStringRx.IsMatch(t.Text)) return false;
    return true;
  }

  // Row tuples hold literals only: strings, numbers, NULL, 0x hex, optional _binary prefix.
  private bool Rows(List<Tok> t, int i)
  {
    int n = t.Count;
    for (;;)
    {
      if (i >= n || !Is(t[i], 'P', "(")) return false;
      i++;
      for (;;)
      {
        if (i >= n) return false;
        Tok v = t[i];
        if (Is(v, 'P', "-")) { i++; if (i >= n || t[i].Kind != 'N') return false; i++; }
        else if (v.Kind == 'S' || v.Kind == 'N' || v.Kind == 'X') i++;
        else if (Is(v, 'W', "NULL")) i++;
        else if (Is(v, 'W', "_binary")) { i++; if (i >= n || (t[i].Kind != 'S' && t[i].Kind != 'X')) return false; i++; }
        else return false;
        if (i >= n) return false;
        if (Is(t[i], 'P', ",")) { i++; continue; }
        if (Is(t[i], 'P', ")")) { i++; break; }
        return false;
      }
      if (i >= n) return false;
      if (Is(t[i], 'P', ";")) { i++; if (i != n) return false; state = 0; return true; }
      if (!Is(t[i], 'P', ",")) return false;
      i++;
      if (i == n) { state = 2; return true; }
    }
  }

  private static bool Is(Tok t, char kind, string text)
  {
    return t.Kind == kind && string.Equals(t.Text, text, StringComparison.Ordinal);
  }

  private static string FirstIdentifier(List<Tok> tokens)
  {
    foreach (Tok t in tokens) if (t.Kind == 'I') return t.Text;
    return null;
  }

  private bool Listed(List<Tok> tokens)
  {
    string table = FirstIdentifier(tokens);
    return table != null && Regex.IsMatch(table, @"\A" + Name + @"\z", Opt) && allowed.Contains(table);
  }

  private static string Shape(List<Tok> tokens)
  {
    StringBuilder sb = new StringBuilder();
    foreach (Tok t in tokens)
    {
      if (sb.Length > 0) sb.Append(' ');
      switch (t.Kind)
      {
        case 'I': sb.Append("<I>"); break;
        case 'S': sb.Append("<S>"); break;
        case 'N': sb.Append("<N>"); break;
        case 'X': sb.Append("<X>"); break;
        default: sb.Append(t.Text); break;
      }
    }
    return sb.ToString();
  }

  private static bool IsLetter(char c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'); }
  private static bool IsDigit(char c) { return c >= '0' && c <= '9'; }
  private static bool IsHex(char c) { return IsDigit(c) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F'); }

  // One left-to-right pass. Comments, stray backslashes, non-ASCII outside strings and unterminated
  // quotes are refused outright, so there is no second view of the line that could disagree.
  private static bool Tokenize(string s, out List<Tok> tokens)
  {
    tokens = new List<Tok>();
    int n = s.Length;
    int i = 0;
    while (i < n)
    {
      char c = s[i];
      if (c == ' ' || c == '\t') { i++; continue; }
      Tok t = new Tok();
      if (c == '`')
      {
        int j = s.IndexOf('`', i + 1);
        if (j < 0 || j == i + 1 || (j + 1 < n && s[j + 1] == '`')) return false;
        string id = s.Substring(i + 1, j - i - 1);
        foreach (char x in id) if (x == '\'' || x == '"' || x == '\\' || x == ';' || x < 0x20) return false;
        t.Kind = 'I'; t.Text = id; i = j + 1;
      }
      else if (c == '\'' || c == '"')
      {
        int j = i + 1;
        for (;;)
        {
          if (j >= n) return false;
          if (s[j] == '\\') { j += 2; continue; }
          if (s[j] == c)
          {
            if (j + 1 < n && s[j + 1] == c) { j += 2; continue; }
            break;
          }
          j++;
        }
        t.Kind = 'S'; t.Text = s.Substring(i + 1, j - i - 1); i = j + 1;
      }
      else if (c == '#' || c == '\\' || (c == '-' && i + 1 < n && s[i + 1] == '-') || (c == '/' && i + 1 < n && s[i + 1] == '*')) return false;
      else if (IsDigit(c))
      {
        int j = i;
        if (c == '0' && i + 2 < n && (s[i + 1] == 'x' || s[i + 1] == 'X') && IsHex(s[i + 2]))
        {
          j = i + 2;
          while (j < n && IsHex(s[j])) j++;
          t.Kind = 'X';
        }
        else
        {
          while (j < n && IsDigit(s[j])) j++;
          if (j < n && s[j] == '.') { j++; while (j < n && IsDigit(s[j])) j++; }
          if (j < n && (s[j] == 'e' || s[j] == 'E'))
          {
            int k = j + 1;
            if (k < n && (s[k] == '+' || s[k] == '-')) k++;
            if (k < n && IsDigit(s[k])) { while (k < n && IsDigit(s[k])) k++; j = k; }
          }
          t.Kind = 'N';
        }
        if (j < n && (IsLetter(s[j]) || s[j] == '_' || s[j] == '$' || s[j] == '@')) return false;
        t.Text = s.Substring(i, j - i); i = j;
      }
      else if (IsLetter(c) || c == '_' || c == '@')
      {
        int j = i + 1;
        while (j < n && (IsLetter(s[j]) || IsDigit(s[j]) || s[j] == '_' || s[j] == '.' || s[j] == '$' || s[j] == '@')) j++;
        t.Kind = 'W'; t.Text = s.Substring(i, j - i); i = j;
      }
      else if ("(),=<>!-+;".IndexOf(c) >= 0) { t.Kind = 'P'; t.Text = c.ToString(); i++; }
      else return false;
      tokens.Add(t);
    }
    return true;
  }
}
