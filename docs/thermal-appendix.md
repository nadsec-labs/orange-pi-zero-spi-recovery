# Appendix A: CPU throttling, DVFS and thermal policy on Allwinner H5

## A.1 Scope

The PC2 recovery work included preparation for sustained operation under Armbian. A recovery image solves the storage dependency; runtime thermal management controls a different failure mechanism. High temperature and excessive voltage accelerate several silicon ageing mechanisms. Lowering exposure is a reasonable design objective, particularly in a compact enclosure, but the observations below do not estimate the chip's service life.

The reported policy was applied on the tested H5 board running full Linux. It is not a specification for all Sunxi devices and is not present in the compact Zero recovery image. There, CPUFreq and the thermal framework are disabled in the supplied kernel configuration.

## A.2 Two control loops, one frequency policy

CPUFreq chooses an operating point in response to CPU load. A thermal zone monitors measured temperature and can request a lower maximum clock through its cooling device. These are distinct feedback loops: the CPUFreq governor became conservative; the thermal governor remained step_wise.

~~~text
CPU utilisation -> conservative -> requested CPU OPP
                                         |
                                   effective limit -> cpufreq driver -> clock/regulator
                                         ^
CPU temperature -> passive trips -> step_wise -> CPU cooling-device constraint
~~~

The measured runtime thermal zone reported cpu-thermal. Its cooling device was cpufreq-cpu0, with a reported maximum cooling state of 8. The active policy range was originally 480000–1368000 kHz. The nominal operating voltages below were read from the active Device Tree OPP table, not measured at the regulator.

| OPP (MHz) | DT nominal voltage (V) | Available under new cap |
|---:|---:|---|
| 480 | 1.04 | yes |
| 648 | 1.04 | yes |
| 816 | 1.10 | yes |
| 960 | 1.20 | yes |
| 1008 | 1.20 | yes |
| 1104 | 1.32 | no |
| 1200 | 1.32 | no |
| 1296 | 1.34 | no |
| 1368 | 1.40 | no |

The OPP table itself was not edited. A policy maximum of 1008 MHz excludes the upper four entries. Thermal requests may further restrict the available range.

## A.3 Actual configuration

| Setting | Initial | Applied |
|---|---|---|
| CPUFreq governor | ondemand | conservative |
| CPU policy range | 480–1368 MHz | 480–1008 MHz |
| Load thresholds | not recorded | up 70%; down 35% |
| Frequency step | not recorded | 10% of maximum frequency |
| Sampling period | not recorded | 100,000 µs |
| Thermal governor | step_wise | step_wise |
| Passive trips (°C) | 75, 80, 85, 90, 95 | 65, 70, 75, 80, 85 |
| Critical trip (°C) | 105 | 105 |

The following is the applied configuration (frequency values in kHz; period in microseconds):

~~~sh
FREQ_MIN=480000
FREQ_MAX=1008000
SEUIL_MONTEE=70
SEUIL_DESCENTE=35
PAS=10
PERIODE_US=100000
PALIERS_C="65 70 75 80 85"
~~~

The board-specific service targets /sys/devices/system/cpu/cpufreq/policy0 and /sys/class/thermal/thermal_zone0. The CPUFreq driver resolves requested changes to supported discrete frequencies. A 10% step parameter does not imply a continuous set of physical clock rates.

The actual application logic checks that the zone is cpu-thermal before modifying it. It selects conservative, sets the policy bounds, checks both possible locations for the conservative tunables and updates down_threshold before up_threshold so the threshold relationship stays valid. For the passive trips it enumerates the initial trip indices, ensures each is passive, then converts degrees Celsius to millidegrees:

~~~sh
[ "$(cat $Z/type)" = cpu-thermal ]
echo conservative > "$P/scaling_governor"
echo "$FREQ_MIN" > "$P/scaling_min_freq"
echo "$FREQ_MAX" > "$P/scaling_max_freq"

for d in "$P/conservative" /sys/devices/system/cpu/cpufreq/conservative; do
    [ -d "$d" ] || continue
    echo "$SEUIL_DESCENTE" > "$d/down_threshold"
    echo "$SEUIL_MONTEE" > "$d/up_threshold"
    echo "$PAS" > "$d/freq_step"
    echo "$PERIODE_US" > "$d/sampling_rate"
done
i=0
for t in $PALIERS_C; do
    [ "$(cat "$Z/trip_point_${i}_type")" = passive ] || break
    echo $((t * 1000)) > "$Z/trip_point_${i}_temp"
    i=$((i + 1))
done
~~~

This excerpt describes the tested implementation; it is not a generic installer. Sysfs indices, the presence of the governor, permitted trip writes, OPPs and cooling-device bindings must be checked on another kernel before using the same approach. The service is a systemd oneshot, ordered after armbian-hardware-optimize.service, with RemainAfterExit=yes and WantedBy=multi-user.target. Readback on the running PC2 confirmed the resulting governor, policy limits, thresholds and trip values. A static unit file alone would not have provided that evidence.

The critical shutdown threshold is left unchanged, not raised or disabled. It is an emergency protection point, not a sustained operating target.

## A.4 Measured short-load response

![Measured PC2 temperatures and frequencies](../assets/09-pc2-thermal.svg)

| Elapsed from load onset | Before: °C | Before: MHz | After: °C | After: MHz |
|---:|---:|---:|---:|---:|
| Resting sample | 56.499 | — | 55.308 | — |
| 5 s | 88 | 1008 | 78 | 1008 |
| 10 s | 80 | 1104 | 80 | 816 |
| 15 s | 83 | 1008 | 79 | 1008 |
| 20 s | not sampled | — | 77 | 1008 |

Both runs used a short four-core load. The original maximum sampled temperature was 88°C; the revised policy recorded 80°C at most, an 8°C lower sampled peak. Initial frequency samples were 1368, 1368, 1104, 1104 MHz before versus 648, 960, 1008, 1008 MHz after. Once the second load ended the CPU returned to 480 MHz and a reported 57°C, with cooling state zero.

These are sparse samples, not a continuous temperature trace. Different run durations, uncontrolled ambient conditions and no repeated trials prevent statistical conclusions or isolating the contribution of the governor, cap and earlier passive trips.

## A.5 Switching activity and long-term reliability

A first-order CMOS dynamic switching-power estimate is:

    P_dyn ≈ α C V² f

At equal switching activity α and effective capacitance C, the ratio for the two upper allowed OPPs is:

    (1.20 / 1.40)² × (1008 / 1368) ≈ 0.541

Thus the modeled peak dynamic CPU component at the capped OPP is approximately 46% lower. Frequency alone decreases by 26.3%; the nominal OPP voltage decreases by 14.3%. This is an analytical comparison, not a power-meter or regulator measurement. The model omits leakage, peripherals, conversion losses, memory power, changes in activity and longer execution time. A lower peak power does not automatically mean less energy per job.

Reducing temperature and voltage exposure can reduce thermal and electrical stress. Quantifying reliability improvement requires controlled temperature, power and throughput measurements, repeated matched workloads, thermal equilibrium and an ageing model with validated technology parameters. No lifetime multiplier is claimed.

A more complete qualification would record temperature, frequency, cooling state, task completion time and input power simultaneously over sustained matched workloads and repeat across cold boots. The design intent is to keep the restored PC2 operational under a realistic cooling budget, not maximize a benchmark number.

## References

- [Linux CPU performance scaling](https://docs.kernel.org/admin-guide/pm/cpufreq.html)
- [Linux thermal sysfs interface](https://docs.kernel.org/driver-api/thermal/sysfs-api.html)
- [Linux operating performance points](https://docs.kernel.org/power/opp.html)
