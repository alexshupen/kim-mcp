// kim_sample: every frame for sec seconds (default 3), write one line to KimMCP_Log with tag (default KIMSAMPLE):
// the vehicle the player sits in (speed, rpm, gear, throttle, steer) or the character (pos, yaw, stance,
// raised, ads) plus the rendered camera. Read it with kim_log filter=<tag>. Runs as a kept module.
class KimSampler
{
	static ref KimSampler s_Inst;

	string m_sTag;
	int m_iEnd;
	int m_iFrames;

	void Start(string tag, float sec)
	{
		m_sTag = tag;
		m_iEnd = System.GetTickCount() + (int)(sec * 1000);
		GetGame().GetCallqueue().CallLater(Tick, 0, true);
	}

	void Stop()
	{
		if (GetGame())
			GetGame().GetCallqueue().Remove(Tick);
	}

	void Tick()
	{
		if (System.GetTickCount() > m_iEnd)
		{
			KimMCP_Log.Add(m_sTag, string.Format("done frames=%1", m_iFrames));
			Stop();
			return;
		}
		m_iFrames++;

		IEntity pl = KimArg.Player();
		if (!pl)
			return;

		string s = string.Format("f=%1 dt=%2", m_iFrames, GetGame().GetWorld().GetTimeSlice());
		IEntity veh = CompartmentAccessComponent.GetVehicleIn(pl);
		if (veh)
		{
			s += " veh pos=" + veh.GetOrigin().ToString() + " ypr=" + veh.GetYawPitchRoll().ToString();
			Physics ph = veh.GetPhysics();
			if (ph)
				s += string.Format(" kmh=%1", ph.GetVelocity().Length() * 3.6);
			CarControllerComponent car = CarControllerComponent.Cast(veh.FindComponent(CarControllerComponent));
			if (car && car.GetSimulation())
			{
				VehicleWheeledSimulation sim = car.GetSimulation();
				s += string.Format(" rpm=%1 gear=%2 thr=%3 steer=%4", sim.EngineGetRPM(), car.GetCurrentGear(), sim.GetThrottle(), sim.GetSteering());
			}
		}
		else
		{
			s += " chr pos=" + pl.GetOrigin().ToString() + " ypr=" + pl.GetYawPitchRoll().ToString();
			ChimeraCharacter ch = ChimeraCharacter.Cast(pl);
			if (ch && ch.GetCharacterController())
			{
				CharacterControllerComponent c = ch.GetCharacterController();
				s += string.Format(" stance=%1 raised=%2 ads=%3", c.GetStance(), c.IsWeaponRaised(), c.IsWeaponADS());
			}
		}

		CameraBase cam = GetGame().GetCameraManager().CurrentCamera();
		if (cam)
			s += " cam=" + cam.GetOrigin().ToString() + " camYPR=" + cam.GetYawPitchRoll().ToString();

		KimMCP_Log.Add(m_sTag, s);
	}
}

void KimExecStop()
{
	if (KimSampler.s_Inst)
		KimSampler.s_Inst.Stop();
	KimSampler.s_Inst = null;
}

void KimExec(KimMCP_ExecCtx ctx)
{
	if (!KimArg.Player())
	{
		ctx.Out("error: no player (sampling needs play mode)");
		return;
	}
	KimSampler.s_Inst = new KimSampler();
	string tag = KimArg.S(ctx, "tag", "KIMSAMPLE");
	float sec = KimArg.F(ctx, "sec", 3);
	KimSampler.s_Inst.Start(tag, sec);
	ctx.Out(string.Format("sampling %1 s as %2", sec, tag));
}
