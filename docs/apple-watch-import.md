# Import Apple Watch running and hiking workouts

Stride accepts running and hiking workout summaries from a Health Auto Export Version 2 JSON file. Export the workouts on your iPhone, transfer the file, preview it in Stride, then confirm the import. Strength sets, repetitions, loads, and effort remain manual entries.

This is a manual file workflow. Importing a file does not connect your watch, enable background delivery, or configure future synchronization.

## Prepare the source

1. Record your running or hiking workout and finish it. Confirm that the workout is visible in Apple Health before exporting.
2. Open Health Auto Export on your iPhone. If you do not have it, obtain the app separately before following these steps. Stride does not install or configure it for you.
3. Check access in Apple Health: open your profile, then **Apps**, then **Health Auto Export**. Enable the data types you intend to export, including workouts and heart rate when available. HealthyApps documents this path in its [missing-data guide](https://help.healthyapps.dev/en/health-auto-export/troubleshooting/missing-data/).

## Create the JSON file

1. Open Health Auto Export's sidebar and choose **Manual Export**.
2. Choose a short **Date Range**, such as **Last 7 Days**, or choose **Custom**.
3. Set **Export Format** to **JSON** and **Export Version** to **2**.
4. Enable **Export Workouts**. In **Select Workouts**, select **Running** and **Hiking**.
5. Disable other data types. Leave **Include GPX Routes** off. If an **Include Route Data** option is shown, leave that off too.
6. Leave **Include Workout Metrics** off for smaller files. Stride reads summary heart rate when present; it does not import detailed heart rate samples or calculate an average from them.
7. Tap **Export**. Share the resulting `.json` file to the device where you use Stride, for example with AirDrop. If you receive a ZIP, extract the JSON first.

These controls and the sharing flow are documented in the [HealthyApps Manual Export guide](https://help.healthyapps.dev/en/health-auto-export/manual-export/). Its instruction is: “Open the sidebar, then tap Manual Export.”

Keep each file at or below **2 MB** and **500 workouts**. If a file is larger, reduce the date range and export fewer types. You can import multiple smaller files.

## Preview and confirm in Stride

1. Open **Profile**, then **Import & export**.
2. Choose the Health Auto Export `.json` file.
3. Choose **Preview import**. Review the session count, skipped workout count, duplicate external IDs, and any reported issues.
4. Choose **Confirm import** when the preview is correct.
5. Open **Plan**, page back to the week of the imported running or hiking session, and open it to check its summary.

Use **import** for these workout files. **Restore** is for a versioned Stride backup and requires an empty journal. A preview alone does not save the imported sessions.

Previously imported workout IDs are detected by the existing import preview and skipped on confirmation. Overlapping date ranges therefore do not add the same identified workout again. A corrected export with the same workout ID is also skipped; it does not replace the saved workout automatically. Duplicate IDs inside one source file are rejected.

## What the import retains

| Source field | Stride record |
| --- | --- |
| `id` | Stable session and summary identifiers, plus the external workout ID |
| `name` equal to `Running` or `Hiking` | Completed workout title |
| `start`, `end` | Start and completion instants, normalized to UTC |
| `duration` | Recorded duration in seconds; elapsed seconds calculated separately from start/end |
| `distance` with `mi` or `km` | Actual distance in meters; original value and unit in notes |
| `avgHeartRate`, or `heartRate.avg` | Average heart rate in bpm, rounded to an integer; original value in notes |
| Supported energy, speed, elevation, cadence, environmental and heart rate summaries | Original values and units in summary notes |

Missing optional measurements remain unknown (`null`). Moving time is unknown because the supported format does not provide an explicit moving-time summary. A timezone offset identifies an instant but does not identify an IANA timezone such as `America/Vancouver`; the original date strings and offsets remain in notes. Stride does not infer which device recorded the workout from the fact that it came through Apple Health.

The imported summary has source **Apple Health via Health Auto Export** and measured provenance. It contains one structural summary interval with no prescribed targets. Completed distance, duration, and heart rate are actual performance, not an invented original workout plan.

Stride ignores other workout types, GPS routes, metadata, time-series samples, and non-workout health data. The skipped workout count covers unsupported workout types. Their sets are not converted into strength logs. Enter strength work manually using the workout's actual sets.

HealthyApps documents the [file envelope](https://help.healthyapps.dev/en/health-auto-export/export-format/) as a `data` object with a `workouts` array. Its [v2 workout specification](https://help.healthyapps.dev/en/health-auto-export/export-format/workouts/) defines required `id`, `name`, `start`, `end`, and `duration` fields and the optional summary quantities. Export settings and formats may change; these instructions were checked against those official pages on October 6, 2026.

## Resolve import errors

- **Unknown format or missing ID:** re-export with JSON, Version 2, and Export Workouts enabled. CSV, Apple Health XML, GPX, and legacy v1 workout files are unsupported.
- **No running or hiking sessions:** check the selected dates, selected workout types, and Apple Health permissions. Only source names exactly equal to `Running` or `Hiking` are supported.
- **Missing heart rate or distance:** inspect the original workout in Apple Health and the JSON summary. Stride preserves missing data and does not fill it from samples or assumptions.
- **Invalid time or units:** retain the original export settings and export again. Supported dates include an explicit timezone offset. Unsupported summary units and malformed values are rejected rather than guessed.
- **Too many workouts or file too large:** shorten the export date range. Disable routes, detailed workout metrics, and unrelated health data.
- **Preview expired:** choose Preview import again before confirming.

## Future automatic imports

Health Auto Export offers automations separately, but this Stride workflow provides file import only. Do not point an automation at Stride's internal journal route: that route is not an authenticated Health Auto Export receiver. A future automatic connection would need its own authenticated receiving setup, duplicate handling, and delivery status. No such connection is configured by these instructions.
