// kim_vehicle: action = state (default) | enter | exit. enter: nearest vehicle within radius (default 30 m),
// seat = pilot (default) | cargo | turret.
class KimNearestVehicle
{
	IEntity best;
	float bestDist = 1e9;
	vector center;

	bool Cb(IEntity e)
	{
		if (!Vehicle.Cast(e) || !e.FindComponent(BaseCompartmentManagerComponent))
			return true;
		float dist = vector.Distance(e.GetOrigin(), center);
		if (dist < bestDist)
		{
			bestDist = dist;
			best = e;
		}
		return true;
	}
}

void KimVehicleState(KimMCP_ExecCtx ctx, IEntity veh)
{
	ctx.Out("vehicle " + KimArg.Prefab(veh));
	ctx.Out("pos " + veh.GetOrigin().ToString() + " ypr " + veh.GetYawPitchRoll().ToString());
	Physics ph = veh.GetPhysics();
	if (ph)
		ctx.Out("speedKmh " + (ph.GetVelocity().Length() * 3.6).ToString() + " angVel " + ph.GetAngularVelocity().ToString());

	CarControllerComponent car = CarControllerComponent.Cast(veh.FindComponent(CarControllerComponent));
	if (car)
	{
		ctx.Out("engineOn " + car.IsEngineOn().ToString() + " gear " + car.GetCurrentGear().ToString() + " handbrake " + car.GetHandBrake().ToString());
		VehicleWheeledSimulation sim = car.GetSimulation();
		if (sim)
		{
			ctx.Out("rpm " + sim.EngineGetRPM().ToString() + " throttle " + sim.GetThrottle().ToString() + " steer " + sim.GetSteering().ToString());
			string w;
			for (int i = 0; i < sim.WheelCount(); i++)
				w += string.Format("%1:%2 ", i, sim.WheelHasContact(i));
			ctx.Out("wheelContact " + w);
		}
	}

	DamageManagerComponent dm = DamageManagerComponent.Cast(veh.FindComponent(DamageManagerComponent));
	if (dm)
		ctx.Out("health " + dm.GetHealthScaled().ToString());
}

void KimExec(KimMCP_ExecCtx ctx)
{
	IEntity pl = KimArg.Player();
	if (!pl)
	{
		ctx.Out("error: no player");
		return;
	}
	CompartmentAccessComponent acc = CompartmentAccessComponent.Cast(pl.FindComponent(CompartmentAccessComponent));
	IEntity inVeh = CompartmentAccessComponent.GetVehicleIn(pl);
	string action = KimArg.S(ctx, "action", "state");

	if (action == "enter")
	{
		if (inVeh)
		{
			ctx.Out("already in " + KimArg.Prefab(inVeh));
			return;
		}
		KimNearestVehicle q = new KimNearestVehicle();
		q.center = pl.GetOrigin();
		GetGame().GetWorld().QueryEntitiesBySphere(q.center, KimArg.F(ctx, "radius", 30), q.Cb, null, EQueryEntitiesFlags.DYNAMIC);
		if (!q.best)
		{
			ctx.Out("error: no vehicle in radius");
			return;
		}
		ECompartmentType type = ECompartmentType.PILOT;
		string seat = KimArg.S(ctx, "seat", "pilot");
		if (seat == "cargo")
			type = ECompartmentType.CARGO;
		else if (seat == "turret")
			type = ECompartmentType.TURRET;
		BaseCompartmentSlot slot = acc.FindFreeCompartment(q.best, type);
		if (!slot)
		{
			ctx.Out("error: no free " + seat + " seat in " + KimArg.Prefab(q.best));
			return;
		}
		bool ok = acc.GetInVehicle(q.best, slot, true, -1, ECloseDoorAfterActions.INVALID, false);
		ctx.Out("enter " + ok.ToString() + " " + KimArg.Prefab(q.best) + " dist " + q.bestDist.ToString());
		return;
	}

	if (action == "exit")
	{
		if (!inVeh)
		{
			ctx.Out("not in a vehicle");
			return;
		}
		ctx.Out("exit " + acc.GetOutVehicle(EGetOutType.TELEPORT, -1, ECloseDoorAfterActions.INVALID, false).ToString());
		return;
	}

	if (!inVeh)
	{
		ctx.Out("not in a vehicle");
		return;
	}
	KimVehicleState(ctx, inVeh);
}
