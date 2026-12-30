# Builds examples/demo.html: a 100,000 x 30 synthetic data set covering every
# column type. Run from the package root: Rscript examples/make-demo.R
if (requireNamespace("pkgload", quietly = TRUE) && file.exists("DESCRIPTION")) {
  pkgload::load_all(quiet = TRUE)
} else {
  library(plank)
}

source("examples/demo-data.R")
n <- 100000
demo <- demo_data(n)

t0 <- Sys.time()
save_plank(demo, "examples/demo.html", title = "Plank demo",
  notes = "100,000 fake records with 30 columns of every type",
  views = list(
    "Older West" = plank_view(
      columns = c("record_id", "state", "region", "age", "income", "enrolled"),
      where = "age >= 65 AND region = 'West'",
      sort = "-income"
    ),
    "Region by enrolment" = plank_view(counts = c("region", "enrolled")),
    "Income for age" = plank_view(
      columns = c("record_id", "state", "age", "income", "per_year"),
      calculated = c(per_year = "income / age"),
      where = "per_year > 1000",
      sort = "-per_year"
    ),
    "Older incomes" = plank_view(
      where = "age >= 65",
      cross_table = list(rows = "region", columns = "enrolled", show = "mean", value = "income", sort = "-total")
    )
  ))
cat(sprintf(
  "demo.html: %d x %d, %.1f MB, written in %.1fs\n",
  nrow(demo), ncol(demo), file.size("examples/demo.html") / 1e6,
  as.numeric(difftime(Sys.time(), t0, units = "secs"))
))

# The summary row's figures, missing values left out.
figures <- function(d) list(
  income = list(
    mean = mean(d$income, na.rm = TRUE), median = stats::median(d$income, na.rm = TRUE),
    sum = sum(d$income, na.rm = TRUE), min = min(d$income, na.rm = TRUE), max = max(d$income, na.rm = TRUE),
    missing = sum(is.na(d$income)), distinct = length(unique(d$income[!is.na(d$income)]))
  ),
  age = list(mean = mean(d$age, na.rm = TRUE), median = stats::median(d$age, na.rm = TRUE)),
  enrolled = list(mean = 100 * mean(d$enrolled, na.rm = TRUE), sum = sum(d$enrolled, na.rm = TRUE), missing = sum(is.na(d$enrolled))),
  state = list(distinct = length(unique(d$state))),
  comment = list(distinct = length(unique(d$comment[!is.na(d$comment)])), missing = sum(is.na(d$comment))),
  visit_date = list(min = format(min(d$visit_date, na.rm = TRUE)), max = format(max(d$visit_date, na.rm = TRUE))),
  updated_at = list(min = format(min(d$updated_at), "%Y-%m-%d %H:%M:%S"), max = format(max(d$updated_at), "%Y-%m-%d %H:%M:%S"))
)

# Region down the side, enrolled across the top, totals on both: value(cell, its row)
# of the rows behind each cell.
cross <- function(d, value) {
  e <- ifelse(is.na(d$enrolled), "NA", as.character(d$enrolled))
  each <- function(x) sapply(x, identity, simplify = FALSE, USE.NAMES = TRUE)
  lapply(each(c(sort(unique(d$region)), "Total")), function(r) {
    row <- if (r == "Total") rep(TRUE, nrow(d)) else d$region == r
    lapply(each(c("FALSE", "TRUE", "NA", "Total")), function(k) {
      value(d[row & (k == "Total" | e == k), ], d[row, ])
    })
  })
}
older <- demo[demo$age >= 65 & !is.na(demo$age), ]
# What calculated columns should hold: missing values, sum and a filtered count.
calc_check <- function(v, over) list(missing = sum(is.na(v)), sum = sum(v, na.rm = TRUE), over = sum(v > over, na.rm = TRUE))

# Row counts the viewer should reproduce for the same filters.
expected <- list(
  total = n,
  age_30_40 = sum(demo$age >= 30 & demo$age <= 40, na.rm = TRUE),
  income_na = sum(is.na(demo$income)),
  region_west_south = sum(demo$region %in% c("West", "South")),
  enrolled_true = sum(demo$enrolled %in% TRUE),
  comment_review = sum(grepl("review", demo$comment, fixed = TRUE)),
  visit_2023_06 = sum(format(demo$visit_date, "%Y-%m") == "2023-06", na.rm = TRUE),
  updated_march_local = sum(format(demo$updated_at, "%Y-%m-%d") >= "2024-03-10" &
    format(demo$updated_at, "%Y-%m-%d") <= "2024-03-10"),
  combo = sum(demo$age >= 30 & demo$age <= 40 & demo$region %in% c("West", "South") &
    demo$enrolled %in% TRUE, na.rm = TRUE),
  search_alaska = sum(demo$state == "Alaska"),
  age_min = min(demo$age, na.rm = TRUE),
  first_sorted_income = sprintf("%s", demo$record_id[order(demo$income, seq_len(n))][1]),
  # The comments differ in letters and four-digit numbers only, so byte
  # order matches the viewer's natural order.
  first_sorted_comment = sprintf("%s", demo$record_id[order(demo$comment, seq_len(n), method = "radix")][1]),
  last_sorted_comment = sprintf("%s", demo$record_id[order(demo$comment, -seq_len(n), method = "radix", decreasing = TRUE)][1]),
  top_income = max(demo$income, na.rm = TRUE),

  # WHERE queries (same text as typed in the browser)
  q_age_region = sum(demo$age > 30 & demo$region %in% c("West", "South"), na.rm = TRUE),
  q_regex = sum(grepl("^(called|left)", demo$comment) & !is.na(demo$comment)),
  q_like = sum(grepl("review", demo$comment, ignore.case = TRUE) & !is.na(demo$comment)),
  q_null = sum(is.na(demo$income) | demo$income < 20000, na.rm = TRUE),
  q_dates = sum(demo$visit_date >= as.Date("2023-01-01") & demo$visit_date <= as.Date("2023-06-30"), na.rm = TRUE),
  q_year_not = sum(format(demo$visit_date, "%Y") == "2024" & demo$enrolled %in% FALSE, na.rm = TRUE),
  q_age_region_enrolled = sum(demo$age > 30 & demo$region %in% c("West", "South") & demo$enrolled %in% TRUE, na.rm = TRUE),
  q_hidden = sum(demo$measure_03 > 30, na.rm = TRUE),
  q_arith = sum(demo$income / 1000 >= 50, na.rm = TRUE),

  # column filter options
  comment_regex = sum(grepl("^needs|voicemail", demo$comment, ignore.case = TRUE) & !is.na(demo$comment)),
  comment_regex_cs = sum(grepl("^Needs|voicemail", demo$comment) & !is.na(demo$comment)),
  region_exact_west = sum(demo$region == "West"),
  search_regex_ala = sum(grepl("^ala", demo$state, ignore.case = TRUE)),

  # OR column filters: (age >= 61 OR income >= 100000) AND region West
  or_age_income = sum(demo$age >= 61 | demo$income >= 100000, na.rm = TRUE),
  or_age_income_west = sum((demo$age >= 61 | demo$income >= 100000) & demo$region == "West", na.rm = TRUE),

  # counts beside a checklist's values, with other columns filtered
  facet_state_west = as.list(table(demo$state[demo$region == "West"])),
  facet_region_west_young = as.list(table(demo$region[demo$age <= 30 & !is.na(demo$age)])),
  facet_state_or = as.list(table(demo$state[(demo$age >= 61 | demo$income >= 100000) %in% TRUE])),
  facet_age_na_west = sum(is.na(demo$age[demo$region == "West"])),

  # the summary row, over every row and over one state's older people
  figures_all = figures(demo),
  figures_alabama_old = figures(demo[demo$state == "Alabama" & demo$age >= 65 & !is.na(demo$age), ]),

  # cross-tables of region by enrolled
  cross_rows = cross(demo, function(d, row) nrow(d)),
  cross_mean_income = cross(demo, function(d, row) mean(d$income, na.rm = TRUE)),
  cross_median_income = cross(demo, function(d, row) stats::median(d$income, na.rm = TRUE)),
  cross_sum_income = cross(demo, function(d, row) sum(d$income, na.rm = TRUE)),
  cross_share_older = cross(older, function(d, row) 100 * nrow(d) / nrow(row)),

  # calculated columns
  calc_ratio = calc_check(demo$income / demo$age, 1000),
  calc_row_mean = calc_check(rowMeans(cbind(demo$measure_01, demo$measure_02, demo$measure_03), na.rm = TRUE), 21),
  calc_row_max = calc_check(pmax(demo$measure_01, demo$measure_02, demo$measure_03, na.rm = TRUE), 32),
  calc_days = calc_check(as.numeric(demo$visit_date - as.Date("2022-01-01")), 500),
  calc_log = calc_check(log(demo$income), 11),
  calc_group = as.list(table(ifelse(is.na(demo$age), "NA", ifelse(demo$age >= 65, "Older", "Younger")))),
  calc_group_income = as.list(tapply(demo$income, ifelse(demo$age >= 65, "Older", "Younger"), function(v) signif(mean(v, na.rm = TRUE), 7))),

  # exports of region == 'West' (first 10 columns), read back in R
  west_income_sum = sum(demo$income[demo$region == "West"], na.rm = TRUE),
  west_age_na = sum(is.na(demo$age[demo$region == "West"])),
  west_visit_first = format(demo$visit_date[demo$region == "West"][1]),
  west_updated_first = format(demo$updated_at[demo$region == "West"][1], "%Y-%m-%d %H:%M:%S"),

  # Counts panel
  counts_region = as.list(table(demo$region)),
  counts_region_enrolled = {
    tab <- table(demo$region, ifelse(is.na(demo$enrolled), "NA", ifelse(demo$enrolled, "TRUE", "FALSE")))
    out <- list()
    for (r in rownames(tab)) for (e in colnames(tab)) if (tab[r, e] > 0) out[[paste(r, e)]] <- tab[r, e]
    out
  },
  mean_income_region = as.list(tapply(demo$income, demo$region, function(v) signif(mean(v, na.rm = TRUE), 7))),
  income_under_100k = sum(demo$income < 1e5, na.rm = TRUE),
  # the hour before clocks went forward in Chicago, and the day it happened
  updated_dst_hour = sum(format(demo$updated_at, "%Y-%m-%d %H") == "2024-03-10 01"),
  visit_months = length(unique(format(demo$visit_date[!is.na(demo$visit_date)], "%Y-%m"))) + 1L,

  # Views
  view_older_west = sum(demo$age >= 65 & demo$region == "West", na.rm = TRUE),
  view_cross = {
    older <- demo[which(demo$age >= 65), ]
    m <- sort(tapply(older$income, older$region, mean, na.rm = TRUE), decreasing = TRUE)
    list(rows = nrow(older), order = names(m), totals = round(as.vector(m), 2))
  },
  view_per_year = sum(demo$income / demo$age > 1000, na.rm = TRUE),
  view_per_year_first = demo$record_id[which.max(demo$income / demo$age)],
  view_older_west_first = {
    keep <- which(demo$age >= 65 & demo$region == "West")
    demo$record_id[keep[order(-demo$income[keep], keep, na.last = TRUE)][1]]
  }
)
# A password-protected copy of the first 2,000 rows, for the unlock tests.
locked <- demo[1:2000, ]
save_plank(locked, "examples/demo-locked.html", title = "Locked demo", password = "plank test",
  notes = "Protected notes", where = "region = 'West'")
expected$locked_rows <- nrow(locked)
expected$locked_west <- sum(locked$region == "West")

writeLines(jsonlite::toJSON(expected, auto_unbox = TRUE, digits = NA, pretty = TRUE), "examples/demo-expected.json")
