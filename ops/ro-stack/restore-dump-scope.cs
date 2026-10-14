// Compiled by restore-tables.ps1 (Add-Type, C# 5). Strict scope check for a mysqldump file.
// Every line is tokenized once, left to right, the way the mysql client reads it (backtick identifiers,
// quoted strings with escapes, comments, numbers, words, punctuation). The token stream must then match
// a statement shape that mysqldump itself writes; SET lines must equal an explicit list byte for byte.
// Anything else is refused before the client starts.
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
  // Every SET line mariadb-dump 12.3 writes, byte for byte (header, per-table, data and footer). Any other
  // SET, in any spelling, value or comment wrapper, is refused.
  private static readonly HashSet<string> SetLines = new HashSet<string>(StringComparer.Ordinal)
  {
    "/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;",
    "/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;",
    "/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;",
    "/*!40101 SET NAMES utf8mb4 */;",
    "/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;",
    "/*!40103 SET TIME_ZONE='+00:00' */;",
    "/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;",
    "/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;",
    "/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;",
    "/*M!100616 SET @OLD_NOTE_VERBOSITY=@@NOTE_VERBOSITY, NOTE_VERBOSITY=0 */;",
    "/*!40101 SET @saved_cs_client     = @@character_set_client */;",
    "/*!40101 SET character_set_client = utf8mb4 */;",
    "/*!40101 SET character_set_client = @saved_cs_client */;",
    "SET @OLD_AUTOCOMMIT=@@AUTOCOMMIT, @@AUTOCOMMIT=0;",
    "SET AUTOCOMMIT=@OLD_AUTOCOMMIT;",
    "/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;",
    "/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;",
    "/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;",
    "/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;",
    "/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;",
    "/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;",
    "/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;",
    "/*M!100616 SET NOTE_VERBOSITY=@OLD_NOTE_VERBOSITY */;",
  };
  private static readonly HashSet<string> ColumnTypes = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
  {
    "tinyint", "smallint", "mediumint", "int", "integer", "bigint", "decimal", "numeric", "float", "double", "real", "bit",
    "char", "varchar", "binary", "varbinary", "tinytext", "text", "mediumtext", "longtext",
    "tinyblob", "blob", "mediumblob", "longblob", "date", "time", "datetime", "timestamp", "year", "enum", "set",
  };
  private static readonly Regex SandboxRx = new Regex(@"\A/\*M?!999999\\- enable the sandbox mode \*/ ?\z", Opt);
  private static readonly Regex VersionRx = new Regex(@"\A/\*M?![0-9]{5,6} +(.*?) *\*/;?\z", Opt);
  private static readonly Regex AlterRx = new Regex(@"\AALTER TABLE <I> (?:DISABLE|ENABLE) KEYS\z", Opt);
  private static readonly Regex DropRx = new Regex(@"\ADROP TABLE IF EXISTS <I> ;\z", Opt);
  private static readonly Regex LockRx = new Regex(@"\ALOCK TABLES <I> WRITE ;\z", Opt);
  private static readonly Regex CreateRx = new Regex(@"\ACREATE TABLE <I> \(\z", Opt);
  private static readonly Regex InsertHeadRx = new Regex(@"\AINSERT INTO <I> VALUES(?: \(.*)?\z", Opt);
  private static readonly Regex CloseRx = new Regex(
    @"\A\) ENGINE = (?:InnoDB|MyISAM|Aria)(?: (?:(?:AUTO_INCREMENT|PAGE_CHECKSUM|TRANSACTIONAL|CHECKSUM|DELAY_KEY_WRITE|KEY_BLOCK_SIZE|STATS_PERSISTENT|STATS_AUTO_RECALC) = <N>" +
    "|(?:DEFAULT )?CHARSET = " + Name + "|COLLATE = " + Name + "|ROW_FORMAT = " + Name + @"|COMMENT = <S>))* ;\z", Opt | RegexOptions.IgnoreCase);

  private readonly HashSet<string> allowed = new HashSet<string>(StringComparer.Ordinal);
  private readonly HashSet<string> created = new HashSet<string>(StringComparer.Ordinal);
  private int state;   // 0 statements, 1 inside CREATE TABLE, 2 inside INSERT rows
  private bool syntax;  // set when a well-formed table-body or closing line is outside the supported grammar

  public static bool Validate(string path, string[] tables)
  {
    return Check(path, tables) == "OK";
  }

  // "OK"; "SYNTAX" when the first refusal is a tokenizable CREATE TABLE body or closing line that the
  // grammar does not support (genuine dumps can hit this); "MISMATCH" for every other refusal.
  public static string Check(string path, string[] tables)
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
            if (!scope.ProcessLine(line.ToString())) return scope.Reason();
            line.Length = 0;
          }
        }
        // A last line without newline keeps any trailing CR, which the control check refuses.
        if (line.Length > 0 && !scope.ProcessLine(line.ToString())) return scope.Reason();
      }
    }
    catch (ArgumentException) { return "MISMATCH"; }   // invalid UTF-8
    if (scope.state != 0) return "MISMATCH";
    foreach (string table in tables) if (!scope.created.Contains(table)) return "MISMATCH";
    return "OK";
  }

  private string Reason() { return syntax ? "SYNTAX" : "MISMATCH"; }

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
    if (line == "COMMIT;" || SetLines.Contains(line) || SandboxRx.IsMatch(line)) return true;
    if (line.StartsWith("/*", StringComparison.Ordinal))
    {
      Match m = VersionRx.Match(line);
      if (!m.Success) return false;
      string body = m.Groups[1].Value;
      if (body.Contains("*/") || body.Contains("/*")) return false;
      if (!Tokenize(body, out tokens)) return false;
      return AlterRx.IsMatch(Shape(tokens)) && Listed(tokens);
    }
    if (!Tokenize(line, out tokens)) return false;
    string shape = Shape(tokens);
    if (shape == "UNLOCK TABLES ;") return true;
    if (DropRx.IsMatch(shape) || LockRx.IsMatch(shape)) return Listed(tokens);
    if (CreateRx.IsMatch(shape))
    {
      if (!Listed(tokens)) return false;
      created.Add(FirstIdentifier(tokens));
      state = 1;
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
      if (!CloseRx.IsMatch(Shape(tokens))) { syntax = true; return false; }
      state = 0;
      return true;
    }
    if (!line.StartsWith("  ", StringComparison.Ordinal)) return false;
    if (BodyLine(tokens)) return true;
    syntax = true;
    return false;
  }

  private static bool Word(List<Tok> t, int i, int n, string w)
  {
    return i < n && t[i].Kind == 'W' && string.Equals(t[i].Text, w, StringComparison.OrdinalIgnoreCase);
  }
  private static bool Punct(List<Tok> t, int i, int n, string p) { return i < n && Is(t[i], 'P', p); }
  private static bool Kind(List<Tok> t, int i, int n, char kind) { return i < n && t[i].Kind == kind; }
  private static bool Int(List<Tok> t, int i, int n)
  {
    return Kind(t, i, n, 'N') && Regex.IsMatch(t[i].Text, @"\A[0-9]{1,5}\z", Opt);
  }
  private static bool IsName(List<Tok> t, int i, int n)
  {
    return Kind(t, i, n, 'W') && Regex.IsMatch(t[i].Text, @"\A" + Name + @"\z", Opt);
  }

  // One definition per line, from a fixed grammar. CHECK, GENERATED, expressions, functional indexes
  // and foreign keys to unlisted tables do not match and are refused.
  private bool BodyLine(List<Tok> t)
  {
    int n = t.Count;
    if (n > 0 && Punct(t, n - 1, n, ",")) n--;
    if (n == 0) return false;
    if (t[0].Kind == 'I') return Column(t, n);
    int i;
    if (Word(t, 0, n, "PRIMARY") && Word(t, 1, n, "KEY")) i = 2;
    else if (Word(t, 0, n, "UNIQUE") && Word(t, 1, n, "KEY") && Kind(t, 2, n, 'I')) i = 3;
    else if (Word(t, 0, n, "KEY") && Kind(t, 1, n, 'I')) i = 2;
    else if (Word(t, 0, n, "CONSTRAINT") && Kind(t, 1, n, 'I')) return Foreign(t, n);
    else return false;
    if (!ColList(t, ref i, n, true)) return false;
    if (Word(t, i, n, "USING"))
    {
      i++;
      if (!Word(t, i, n, "BTREE") && !Word(t, i, n, "HASH")) return false;
      i++;
    }
    return i == n;
  }

  private static bool ColList(List<Tok> t, ref int i, int n, bool prefix)
  {
    if (!Punct(t, i, n, "(")) return false;
    i++;
    for (;;)
    {
      if (!Kind(t, i, n, 'I')) return false;
      i++;
      if (prefix && Punct(t, i, n, "("))
      {
        if (!Int(t, i + 1, n) || !Punct(t, i + 2, n, ")")) return false;
        i += 3;
      }
      if (Punct(t, i, n, ",")) { i++; continue; }
      if (!Punct(t, i, n, ")")) return false;
      i++;
      return true;
    }
  }

  private bool Foreign(List<Tok> t, int n)
  {
    int i = 2;
    if (!Word(t, i++, n, "FOREIGN") || !Word(t, i++, n, "KEY")) return false;
    if (!ColList(t, ref i, n, false)) return false;
    if (!Word(t, i++, n, "REFERENCES") || !Kind(t, i, n, 'I')) return false;
    if (!allowed.Contains(t[i].Text)) return false;
    i++;
    if (!ColList(t, ref i, n, false)) return false;
    bool onDelete = false, onUpdate = false;
    while (i < n)
    {
      if (!Word(t, i, n, "ON")) return false;
      if (Word(t, i + 1, n, "DELETE") && !onDelete) onDelete = true;
      else if (Word(t, i + 1, n, "UPDATE") && !onUpdate) onUpdate = true;
      else return false;
      i += 2;
      if (Word(t, i, n, "CASCADE") || Word(t, i, n, "RESTRICT")) i++;
      else if (Word(t, i, n, "NO") && Word(t, i + 1, n, "ACTION")) i += 2;
      else if (Word(t, i, n, "SET") && (Word(t, i + 1, n, "NULL") || Word(t, i + 1, n, "DEFAULT"))) i += 2;
      else return false;
    }
    return true;
  }

  private static bool Column(List<Tok> t, int n)
  {
    int i = 1;
    if (!Kind(t, i, n, 'W') || !ColumnTypes.Contains(t[i].Text)) return false;
    bool list = Word(t, i, n, "enum") || Word(t, i, n, "set");
    i++;
    if (Punct(t, i, n, "("))
    {
      i++;
      if (list)
      {
        for (;;)
        {
          if (!Kind(t, i, n, 'S')) return false;
          i++;
          if (Punct(t, i, n, ",")) { i++; continue; }
          break;
        }
      }
      else
      {
        if (!Int(t, i, n)) return false;
        i++;
        if (Punct(t, i, n, ",")) { i++; if (!Int(t, i, n)) return false; i++; }
      }
      if (!Punct(t, i, n, ")")) return false;
      i++;
    }
    else if (list) return false;
    if (Word(t, i, n, "UNSIGNED")) i++;
    if (Word(t, i, n, "ZEROFILL")) i++;
    if (Word(t, i, n, "CHARACTER") && Word(t, i + 1, n, "SET"))
    {
      if (!IsName(t, i + 2, n)) return false;
      i += 3;
    }
    if (Word(t, i, n, "COLLATE"))
    {
      if (!IsName(t, i + 1, n)) return false;
      i += 2;
    }
    if (Word(t, i, n, "NOT") && Word(t, i + 1, n, "NULL")) i += 2;
    else if (Word(t, i, n, "NULL")) i++;
    if (Word(t, i, n, "DEFAULT"))
    {
      i++;
      if (Word(t, i, n, "NULL")) i++;
      else if (Kind(t, i, n, 'S')) i++;
      else if (Punct(t, i, n, "-") && Kind(t, i + 1, n, 'N')) i += 2;
      else if (Kind(t, i, n, 'N')) i++;
      else if (Word(t, i, n, "b") && Kind(t, i + 1, n, 'S') && Regex.IsMatch(t[i + 1].Text, @"\A[01]*\z", Opt)) i += 2;
      else if (Word(t, i, n, "CURRENT_TIMESTAMP")) i = Fsp(t, i + 1, n);
      else return false;
      if (i < 0) return false;
    }
    if (Word(t, i, n, "ON") && Word(t, i + 1, n, "UPDATE") && Word(t, i + 2, n, "CURRENT_TIMESTAMP"))
    {
      i = Fsp(t, i + 3, n);
      if (i < 0) return false;
    }
    if (Word(t, i, n, "AUTO_INCREMENT")) i++;
    if (Word(t, i, n, "COMMENT"))
    {
      if (!Kind(t, i + 1, n, 'S')) return false;
      i += 2;
    }
    return i == n;
  }

  // Optional "(" [n] ")" after CURRENT_TIMESTAMP; returns the next index or -1.
  private static int Fsp(List<Tok> t, int i, int n)
  {
    if (!Punct(t, i, n, "(")) return i;
    i++;
    if (Int(t, i, n)) i++;
    return Punct(t, i, n, ")") ? i + 1 : -1;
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
