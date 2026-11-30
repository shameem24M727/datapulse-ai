import re
import numpy as np
import pandas as pd
from typing import List, Dict, Any, Optional

try:
    from sklearn.ensemble import IsolationForest
    from sklearn.impute import SimpleImputer
    SKLEARN_AVAILABLE = True
except ImportError:
    SKLEARN_AVAILABLE = False

# Regex patterns indicating non-feature identifiers or unsuitable metadata
ID_PATTERNS = re.compile(
    r"(^id$|_id$|^id_|uuid|guid|index|row_num|key$|_key$|timestamp|created_at|updated_at|zip|postal|phone|ssn|hash)",
    re.IGNORECASE,
)

def _select_numeric_features(df: pd.DataFrame, profiling_data: Optional[Dict[str, Any]] = None) -> List[str]:
    """
    Selects valid numeric columns suitable for multivariate machine learning.
    Filters out primary keys, auto-increment identifiers, timestamps, and constant columns.
    """
    if profiling_data is None:
        profiling_data = {
            "row_count": len(df),
            "columns": []
        }
        for col_name in df.columns:
            s = pd.to_numeric(df[col_name], errors="coerce")
            valid = s.dropna()
            is_num = len(valid) > 0 and len(valid) >= 0.5 * len(df)
            if is_num:
                profiling_data["columns"].append({
                    "column_name": col_name,
                    "is_numeric": True,
                    "min_value": float(valid.min()) if len(valid) else None,
                    "max_value": float(valid.max()) if len(valid) else None,
                    "std_value": float(valid.std()) if len(valid) else None,
                    "unique_count": int(valid.nunique()),
                    "null_count": int(s.isna().sum()),
                    "data_type": "integer" if pd.api.types.is_integer_dtype(df[col_name]) else "float",
                })

    row_count = profiling_data.get("row_count", len(df))
    valid_features: List[str] = []

    for col in profiling_data.get("columns", []):
        col_name = col["column_name"]

        # Must be classified as numeric
        if not col.get("is_numeric", False):
            continue

        # Exclude column names matching identifier or timestamp patterns
        if ID_PATTERNS.search(col_name):
            continue

        # Exclude constant columns (standard deviation == 0 or min == max)
        min_v = col.get("min_value")
        max_v = col.get("max_value")
        std_v = col.get("std_value")
        if min_v is not None and max_v is not None and min_v == max_v:
            continue
        if std_v is not None and std_v == 0:
            continue

        # Exclude auto-increment or unique integer identifiers
        unique_cnt = col.get("unique_count", 0)
        null_cnt = col.get("null_count", 0)
        if row_count > 15 and unique_cnt == (row_count - null_cnt) and col.get("data_type") == "integer":
            continue

        # Check if actual series in df can be converted to numeric with non-zero variance
        if col_name in df.columns:
            s = pd.to_numeric(df[col_name], errors="coerce").dropna()
            if len(s) >= 5 and s.std() > 0:
                valid_features.append(col_name)

    return valid_features

def run_isolation_forest_detection(
    df: pd.DataFrame,
    profiling_data: Optional[Dict[str, Any]] = None,
    contamination: float = 0.05,
    random_state: int = 42,
) -> List[Dict[str, Any]]:
    """
    Executes multivariate IsolationForest anomaly detection on cleaned numeric feature vectors.
    Returns structured anomaly records with explainability metadata and outlier scores.
    """
    anomalies: List[Dict[str, Any]] = []

    if not SKLEARN_AVAILABLE:
        return anomalies

    row_count = profiling_data.get("row_count", len(df)) if profiling_data else len(df)

    # IsolationForest requires sufficient samples for statistically meaningful partitioning
    if row_count < 10:
        return anomalies

    features = _select_numeric_features(df, profiling_data)
    # Require at least 2 numeric features for genuine multivariate spatial outlier detection
    if len(features) < 2:
        return anomalies

    # Extract feature matrix
    X_df = df[features].copy()
    for col in features:
        X_df[col] = pd.to_numeric(X_df[col], errors="coerce")

    # If all values are NaN across any row, drop or impute
    # Median imputation preserves spatial distribution without dropping rows with partial nulls
    imputer = SimpleImputer(strategy="median")
    try:
        X_imputed = imputer.fit_transform(X_df)
    except Exception:
        return anomalies

    # Verify imputed matrix still has variance across at least 2 columns
    stds = np.nanstd(X_imputed, axis=0)
    non_zero_var_idx = np.where(stds > 1e-6)[0]
    if len(non_zero_var_idx) < 2:
        return anomalies

    X_final = X_imputed[:, non_zero_var_idx]
    active_features = [features[i] for i in non_zero_var_idx]

    # Calculate calibrated contamination factor (capped between 0.01 and 0.10)
    adjusted_contamination = min(0.10, max(0.01, contamination))

    try:
        model = IsolationForest(
            n_estimators=100,
            contamination=adjusted_contamination,
            random_state=random_state,
            n_jobs=-1,
        )
        preds = model.fit_predict(X_final)
        decision_scores = model.decision_function(X_final)  # Negative scores are abnormal
    except Exception:
        return anomalies

    is_outlier = preds == -1
    outlier_count = int(np.sum(is_outlier))

    if outlier_count > 0:
        outlier_indices = np.where(is_outlier)[0]
        outlier_scores = decision_scores[is_outlier]

        # Sort outliers by severity (lowest decision score = most abnormal)
        sorted_order = np.argsort(outlier_scores)
        worst_score = float(outlier_scores[sorted_order[0]])
        mean_score = float(np.mean(outlier_scores))

        # Sample top flagged records with feature values and localized deviations
        sample_records = []
        means = np.mean(X_final, axis=0)
        final_stds = np.std(X_final, axis=0)

        for idx in sorted_order[:5]:
            row_idx = int(outlier_indices[idx])
            rec_vals = {}
            contributing_factors = []

            for f_i, f_name in enumerate(active_features):
                val = float(X_final[row_idx, f_i])
                rec_vals[f_name] = round(val, 2)
                f_std = final_stds[f_i] if final_stds[f_i] > 0 else 1.0
                z_approx = abs(val - means[f_i]) / f_std
                if z_approx > 1.8:
                    contributing_factors.append(f"{f_name} ({z_approx:.1f}σ from mean)")

            sample_records.append({
                "row_index": row_idx,
                "anomaly_score": round(float(outlier_scores[idx]), 4),
                "feature_values": rec_vals,
                "primary_deviations": contributing_factors,
            })

        # Severity determination
        outlier_ratio = outlier_count / row_count
        if worst_score < -0.20 or outlier_ratio > 0.08:
            severity = "critical"
        elif worst_score < -0.10 or outlier_ratio > 0.04:
            severity = "high"
        else:
            severity = "medium"

        # Determine primary anomalous column or multivariate scope
        primary_col = active_features[0] if len(active_features) == 1 else f"multivariate({len(active_features)} features)"

        feature_list_str = ", ".join(active_features[:4]) + ("..." if len(active_features) > 4 else "")
        description = (
            f"IsolationForest ML model detected {outlier_count} multivariate outlier(s) "
            f"violating joint distribution across features [{feature_list_str}]. "
            f"Most anomalous score: {worst_score:.4f}."
        )

        anomalies.append({
            "column_name": primary_col,
            "anomaly_type": "isolation_forest",
            "severity": severity,
            "affected_rows": outlier_count,
            "description": description,
            "details": {
                "algorithm": "Isolation Forest (Scikit-Learn)",
                "features_analyzed": active_features,
                "feature_count": len(active_features),
                "total_rows_evaluated": row_count,
                "n_estimators": 100,
                "contamination": adjusted_contamination,
                "worst_decision_score": round(worst_score, 4),
                "mean_outlier_score": round(mean_score, 4),
                "sample_anomalies": sample_records,
            },
        })

    return anomalies

def detect_anomalies(df: pd.DataFrame, profiling_data: Dict[str, Any]) -> List[Dict[str, Any]]:
    """
    Performs comprehensive anomaly detection:
    1. Null value spikes (statistical rule)
    2. Univariate statistical outliers (Z-score and Tukey IQR)
    3. Multivariate spatial outliers via Scikit-Learn IsolationForest
    """
    anomalies: List[Dict[str, Any]] = []
    row_count = profiling_data["row_count"]

    if row_count < 4:
        return anomalies

    # ── 1. Univariate Statistical Detection (Null Spikes, Z-Score, IQR) ─────────
    for col in profiling_data["columns"]:
        col_name = col["column_name"]
        series = df[col_name]

        # Null Value Spike Anomaly
        null_pct = col["null_percentage"]
        if null_pct >= 25.0:
            severity = "critical" if null_pct >= 50.0 else "high"
            anomalies.append({
                "column_name": col_name,
                "anomaly_type": "null_spike",
                "severity": severity,
                "affected_rows": col["null_count"],
                "description": f"High null rate detected in `{col_name}`: {null_pct}% of values are missing ({col['null_count']:,} of {row_count:,} rows).",
                "details": {
                    "method": "Null spike threshold",
                    "null_count": col["null_count"],
                    "null_percentage": null_pct,
                    "threshold_percentage": 25.0,
                },
            })

        # Numeric Outlier Detection (Z-score & IQR)
        if col["is_numeric"] and (row_count - col["null_count"]) >= 5:
            clean_series = series.dropna().astype(float)
            std = clean_series.std()
            mean = clean_series.mean()

            if std > 0:
                # Z-Score Outliers (|z| > 3.0)
                z_scores = np.abs((clean_series - mean) / std)
                z_outliers = clean_series[z_scores > 3.0]
                z_count = int(len(z_outliers))

                if z_count > 0:
                    max_z = float(z_scores.max())
                    outlier_sample = [round(float(v), 2) for v in z_outliers.head(5).tolist()]
                    severity = "critical" if max_z > 5.0 or (z_count / row_count) > 0.05 else "high" if max_z > 4.0 else "medium"

                    anomalies.append({
                        "column_name": col_name,
                        "anomaly_type": "zscore_outlier",
                        "severity": severity,
                        "affected_rows": z_count,
                        "description": f"Found {z_count} statistical outlier(s) in `{col_name}` exceeding 3 standard deviations (max z-score: {max_z:.2f}σ).",
                        "details": {
                            "method": "Z-score (|z| > 3.0)",
                            "mean": round(float(mean), 2),
                            "std_dev": round(float(std), 2),
                            "max_deviation_sigma": round(max_z, 2),
                            "sample_values": outlier_sample,
                        },
                    })

                # IQR Outliers ([Q1 - 1.5*IQR, Q3 + 1.5*IQR])
                q1 = float(clean_series.quantile(0.25))
                q3 = float(clean_series.quantile(0.75))
                iqr = q3 - q1

                if iqr > 0:
                    lower_bound = q1 - 1.5 * iqr
                    upper_bound = q3 + 1.5 * iqr
                    iqr_outliers = clean_series[(clean_series < lower_bound) | (clean_series > upper_bound)]
                    iqr_count = int(len(iqr_outliers))

                    if iqr_count > 0 and (z_count == 0 or iqr_count > z_count):
                        anomalies.append({
                            "column_name": col_name,
                            "anomaly_type": "iqr_outlier",
                            "severity": "medium",
                            "affected_rows": iqr_count,
                            "description": f"Interquartile Range (IQR) filter flagged {iqr_count} values outside expected fence [{lower_bound:.2f}, {upper_bound:.2f}].",
                            "details": {
                                "method": "Tukey IQR Fence (1.5x)",
                                "q1": round(q1, 2),
                                "q3": round(q3, 2),
                                "iqr": round(iqr, 2),
                                "fence_lower": round(lower_bound, 2),
                                "fence_upper": round(upper_bound, 2),
                            },
                        })

    # ── 2. Multivariate Machine Learning Detection (IsolationForest) ───────────
    ml_anomalies = run_isolation_forest_detection(df, profiling_data)
    anomalies.extend(ml_anomalies)

    return anomalies
