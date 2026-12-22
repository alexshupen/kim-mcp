// KimMCP_Drive: background input. Feeds input action values (CharacterForward, CarThrust, ...) into the
// game's own InputManager every frame, so the character or vehicle moves through the normal input path
// without the Workbench window in front. kim_input fills it.
// Dev addon only: a release mod must not reference these classes.

class KimMCP_Drive
{
	protected static ref map<string, float> s_mValue;
	protected static ref map<string, int> s_mUntil; // System.GetTickCount() ms
	protected static ref map<string, int> s_mFrames; // presses: frames left at value 1
	protected static bool s_bTicking;

	// Press a button for exactly 'frames' frames (default 1). Toggles (SwitchCameraType) fired twice when
	// held for 150-300 ms; one frame was right 8 of 8 times (2026-12-22).
	static void Press(string action, int frames = 1)
	{
		if (!s_mFrames)
			s_mFrames = new map<string, int>();
		s_mFrames.Set(action, frames);
		Start();
	}

	// Hold an action at a value for some seconds (0 = one frame).
	static void Hold(string action, float value, float sec)
	{
		if (!s_mValue)
		{
			s_mValue = new map<string, float>();
			s_mUntil = new map<string, int>();
		}
		s_mValue.Set(action, value);
		s_mUntil.Set(action, System.GetTickCount() + (int)(sec * 1000));
		Start();
	}

	static bool Tap(string action, int durationMs)
	{
		InputManager im = GetGame().GetInputManager();
		if (!im)
			return false;
		return im.ActivateAction(action, durationMs);
	}

	static void ReleaseAll()
	{
		if (s_mValue)
		{
			InputManager im = GetGame().GetInputManager();
			if (im)
			{
				foreach (string a, float v : s_mValue)
					im.SetActionValue(a, 0);
			}
			s_mValue.Clear();
			s_mUntil.Clear();
		}
		if (s_mFrames)
			s_mFrames.Clear();
	}

	static string Active()
	{
		if (!s_mValue)
			return string.Empty;
		int now = System.GetTickCount();
		string s;
		foreach (string a, float v : s_mValue)
			s += string.Format("%1=%2 (%3 ms) ", a, v, s_mUntil.Get(a) - now);
		return s;
	}

	protected static void Start()
	{
		if (s_bTicking || !GetGame())
			return;
		s_bTicking = true;
		GetGame().GetCallqueue().CallLater(Tick, 0, true);
	}

	protected static void Tick()
	{
		InputManager im = GetGame().GetInputManager();
		bool noHolds = !s_mValue || s_mValue.IsEmpty();
		bool noPresses = !s_mFrames || s_mFrames.IsEmpty();
		if (!im || (noHolds && noPresses))
		{
			GetGame().GetCallqueue().Remove(Tick);
			s_bTicking = false;
			return;
		}

		if (!noPresses)
		{
			array<string> released = {};
			array<string> keys = {};
			foreach (string k, int f : s_mFrames)
				keys.Insert(k);
			foreach (string pa : keys)
			{
				int left = s_mFrames.Get(pa);
				if (left > 0)
				{
					im.SetActionValue(pa, 1);
					s_mFrames.Set(pa, left - 1);
				}
				else
				{
					im.SetActionValue(pa, 0);
					released.Insert(pa);
				}
			}
			foreach (string ra : released)
				s_mFrames.Remove(ra);
		}

		if (noHolds)
			return;

		int now = System.GetTickCount();
		array<string> done = {};
		foreach (string a, float v : s_mValue)
		{
			if (now > s_mUntil.Get(a))
			{
				im.SetActionValue(a, 0);
				done.Insert(a);
			}
			else
			{
				im.SetActionValue(a, v);
			}
		}

		foreach (string a : done)
		{
			s_mValue.Remove(a);
			s_mUntil.Remove(a);
		}
	}
}
