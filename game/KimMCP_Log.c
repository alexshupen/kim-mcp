// KimMCP_Log: in-memory log lines and debug flags that kim_log reads at once.
// console.log reaches disk 1-2 min late; this buffer does not. Lives in the Game module so mod
// debug scripts can call it (WorkbenchGame handlers can see Game classes, not the other way round).
// Dev addon only: a release mod must not reference these classes.
//
//   KimMCP_Log.Add("KAMDBG", "rel=" + rel.ToString());
//   if (KimMCP_Log.Flag("LOG_CAMERA")) ...

class KimMCP_Log
{
	static const int MAX_LINES = 5000;

	protected static ref array<string> s_aLines;
	protected static ref array<int> s_aSeq;
	protected static int s_iSeq;
	protected static ref map<string, string> s_mFlags;

	static void Add(string tag, string text)
	{
		if (!s_aLines)
		{
			s_aLines = {};
			s_aSeq = {};
		}

		float t = 0;
		if (GetGame() && GetGame().GetWorld())
			t = GetGame().GetWorld().GetWorldTime();

		s_iSeq++;
		s_aLines.Insert(string.Format("%1 %2 %3", t.ToString(), tag, text));
		s_aSeq.Insert(s_iSeq);
		if (s_aLines.Count() > MAX_LINES)
		{
			s_aLines.RemoveOrdered(0);
			s_aSeq.RemoveOrdered(0);
		}
	}

	// Lines after sequence number 'since' whose text contains 'filter' (empty = all), newest 'max' of them.
	static int Read(int since, string filter, int max, notnull array<string> outLines)
	{
		if (!s_aLines)
			return s_iSeq;

		int first = s_aLines.Count();
		int found = 0;
		while (first > 0 && s_aSeq[first - 1] > since && found < max)
		{
			first--;
			if (filter.IsEmpty() || s_aLines[first].Contains(filter))
				found++;
		}

		for (int i = first; i < s_aLines.Count(); i++)
		{
			if (s_aSeq[i] > since && (filter.IsEmpty() || s_aLines[i].Contains(filter)))
				outLines.Insert(s_aLines[i]);
		}
		return s_iSeq;
	}

	static void Clear()
	{
		if (s_aLines)
		{
			s_aLines.Clear();
			s_aSeq.Clear();
		}
	}

	static bool Flag(string name)
	{
		string v = FlagValue(name);
		return v == "1" || v == "true";
	}

	static string FlagValue(string name)
	{
		if (!s_mFlags)
			return string.Empty;
		return s_mFlags.Get(name);
	}

	static void SetFlag(string name, string value)
	{
		if (!s_mFlags)
			s_mFlags = new map<string, string>();
		s_mFlags.Set(name, value);
	}

	static string FlagsText()
	{
		if (!s_mFlags)
			return string.Empty;
		string s;
		foreach (string k, string v : s_mFlags)
			s += k + "=" + v + " ";
		return s;
	}
}
