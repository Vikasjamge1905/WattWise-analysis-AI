import { db } from '../db.ts';

export interface TariffCalculationInput {
  tariffId?: string;
  providerName?: string;
  businessId?: string;
  unitsKwh: number;
  demandKva?: number;
}

export interface TariffCalculationResult {
  tariff_id: string | null;
  tariff_name: string;
  provider_name: string;
  tariff_type: 'flat' | 'slab' | 'historical_effective_rate';
  units_kwh: number;
  energy_charges: number;
  fixed_charges: number;
  demand_charges: number;
  fuel_adjustment_charges: number;
  electricity_duty: number;
  taxes: number;
  other_charges: number;
  subtotal: number;
  total_estimated_cost: number;
  effective_rate_per_kwh: number;
  slab_breakdown: Array<{ range: string; units: number; rate: number; amount: number }>;
  assumptions: string;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function calculateTariffCost(input: TariffCalculationInput): TariffCalculationResult {
  const units = Math.max(0, Number(input.unitsKwh) || 0);
  const demandKva = Math.max(0, Number(input.demandKva) || 0);

  let tariff:
    | {
        id: string;
        provider_name: string;
        tariff_name: string;
        tariff_type: 'flat' | 'slab';
        flat_rate_per_kwh: number | null;
        fixed_charge: number;
        demand_charge_per_kva: number;
        fac_per_kwh: number;
        electricity_duty_pct: number;
        tax_pct: number;
        other_charges: number;
      }
    | undefined;

  if (input.tariffId) {
    tariff = db.prepare(`SELECT * FROM tariffs WHERE id = ? AND is_active = 1`).get(input.tariffId) as typeof tariff;
  } else if (input.providerName) {
    tariff = db
      .prepare(
        `SELECT * FROM tariffs WHERE provider_name = ? AND (business_id = ? OR business_id IS NULL) AND is_active = 1 ORDER BY business_id DESC, effective_from DESC LIMIT 1`
      )
      .get(input.providerName, input.businessId ?? '') as typeof tariff;
  }

  if (!tariff) {
    // Fall back to historical effective rate from consumption_records
    const hist = db
      .prepare(
        `SELECT SUM(electricity_cost) as total_cost, SUM(consumption_kwh) as total_kwh, AVG(fixed_charges) as avg_fixed FROM consumption_records WHERE (? IS NULL OR business_id = ?) AND consumption_kwh > 0`
      )
      .get(input.businessId ?? null, input.businessId ?? null) as
      | { total_cost: number | null; total_kwh: number | null; avg_fixed: number | null }
      | undefined;
    const effRate =
      hist?.total_kwh && hist.total_kwh > 0 && hist.total_cost ? round2(hist.total_cost / hist.total_kwh) : 9.45;
    const energy = round2(units * effRate);
    return {
      tariff_id: null,
      tariff_name: 'Historical Effective Rate Estimate',
      provider_name: input.providerName || 'Generic',
      tariff_type: 'historical_effective_rate',
      units_kwh: round2(units),
      energy_charges: energy,
      fixed_charges: 0,
      demand_charges: 0,
      fuel_adjustment_charges: 0,
      electricity_duty: 0,
      taxes: 0,
      other_charges: 0,
      subtotal: energy,
      total_estimated_cost: energy,
      effective_rate_per_kwh: effRate,
      slab_breakdown: [{ range: 'All units', units: round2(units), rate: effRate, amount: energy }],
      assumptions: `No exact tariff configured; using historical effective rate of ₹${effRate.toFixed(2)}/kWh. Estimates exclude arrears and late payment charges.`,
    };
  }

  let energyCharges = 0;
  const slabBreakdown: Array<{ range: string; units: number; rate: number; amount: number }> = [];

  if (tariff.tariff_type === 'slab') {
    const slabs = db
      .prepare(`SELECT * FROM tariff_slabs WHERE tariff_id = ? ORDER BY slab_order ASC`)
      .all(tariff.id) as Array<{ min_units: number; max_units: number | null; rate_per_kwh: number }>;

    for (const slab of slabs) {
      if (units <= slab.min_units) break;
      const upper = slab.max_units == null ? units : Math.min(units, slab.max_units);
      const slabUnits = Math.max(0, upper - slab.min_units);
      if (slabUnits > 0) {
        const amt = round2(slabUnits * slab.rate_per_kwh);
        energyCharges += amt;
        slabBreakdown.push({
          range: slab.max_units == null ? `${slab.min_units}+ kWh` : `${slab.min_units}–${slab.max_units} kWh`,
          units: round2(slabUnits),
          rate: slab.rate_per_kwh,
          amount: amt,
        });
      }
    }
    energyCharges = round2(energyCharges);
  } else {
    const rate = tariff.flat_rate_per_kwh ?? 8.5;
    energyCharges = round2(units * rate);
    slabBreakdown.push({ range: 'Flat rate', units: round2(units), rate, amount: energyCharges });
  }

  const fixedCharges = round2(tariff.fixed_charge);
  const demandCharges = round2(demandKva * tariff.demand_charge_per_kva);
  const facCharges = round2(units * tariff.fac_per_kwh);
  const baseForDuty = energyCharges + fixedCharges + demandCharges + facCharges;
  const duty = round2(baseForDuty * (tariff.electricity_duty_pct / 100));
  const other = round2(tariff.other_charges);
  const subtotal = round2(baseForDuty + duty + other);
  const taxes = round2(subtotal * (tariff.tax_pct / 100));
  const total = round2(subtotal + taxes);
  const effectiveRate = units > 0 ? round2(total / units) : 0;

  return {
    tariff_id: tariff.id,
    tariff_name: tariff.tariff_name,
    provider_name: tariff.provider_name,
    tariff_type: tariff.tariff_type,
    units_kwh: round2(units),
    energy_charges: energyCharges,
    fixed_charges: fixedCharges,
    demand_charges: demandCharges,
    fuel_adjustment_charges: facCharges,
    electricity_duty: duty,
    taxes,
    other_charges: other,
    subtotal,
    total_estimated_cost: total,
    effective_rate_per_kwh: effectiveRate,
    slab_breakdown: slabBreakdown,
    assumptions: `Computed using ${tariff.tariff_name} (${tariff.provider_name}, ${tariff.tariff_type} tariff), FAC ₹${tariff.fac_per_kwh}/kWh, Electricity Duty ${tariff.electricity_duty_pct}%, Tax ${tariff.tax_pct}%. Estimated bill only; excludes outstanding arrears and late fees.`,
  };
}
