test_that("sort and counts reach the browser in the form it reads", {
  w <- plank(mtcars, sort = c("cyl", "-mpg"), counts = c("cyl", "gear"))
  expect_identical(w$x$sort, list(list(name = "cyl", dir = "asc"), list(name = "mpg", dir = "desc")))
  expect_identical(w$x$counts, list("cyl", "gear"))
  # a single sort column is still a list of one
  expect_identical(plank(mtcars, sort = "-hp")$x$sort, list(list(name = "hp", dir = "desc")))
  d <- plank(mtcars)
  expect_null(d$x$sort)
  expect_null(d$x$counts)
  expect_null(d$x$views)
})

test_that("sort and counts are checked against the data", {
  expect_error(plank(mtcars, sort = "nope"), "Unknown column in `sort`: 'nope'")
  expect_error(plank(mtcars, sort = "-nope"), "Unknown column in `sort`: '-nope'")
  expect_error(plank(mtcars, counts = c("cyl", "zzz")), "Unknown column in `counts`: 'zzz'")
  expect_error(plank(mtcars, counts = c("cyl", "gear", "am")), "one or two")
  expect_error(plank(mtcars, sort = 1), "character vector")
  # sorting needs the column to be shown (mtcars shows rowname and the first nine)
  expect_error(plank(mtcars, sort = "carb"), "must be shown: add 'carb'")
  expect_silent(plank(mtcars, columns = c("carb", "mpg"), sort = "carb"))
  # a column whose name starts with "-" sorts ascending under its own name
  df <- data.frame(`-x` = 3:1, x = 1:3, check.names = FALSE)
  expect_identical(plank(df, sort = "-x")$x$sort, list(list(name = "-x", dir = "asc")))
  expect_identical(plank(df, sort = "--x")$x$sort, list(list(name = "-x", dir = "desc")))
})

test_that("plank_view() checks its arguments and prints", {
  v <- plank_view(columns = c("mpg", "cyl"), where = "mpg > 25", sort = "-mpg", counts = "cyl")
  expect_s3_class(v, "plank_view")
  expect_output(print(v), "where       mpg > 25")
  expect_output(print(plank_view()), "starting columns")
  expect_error(plank_view(columns = 1), "character vector")
  expect_error(plank_view(where = c("a", "b")), "single string")
  expect_error(plank_view(counts = c("a", "b", "c")), "one or two")
  expect_error(plank_view(sort = NA_character_), "character vector")
})

test_that("views are sent as a list with checked columns", {
  w <- plank(mtcars, views = list(
    "Fuel-efficient" = plank_view(columns = c("mpg", "cyl", "hp"), where = "mpg > 25", sort = "-mpg"),
    "By cylinders" = plank_view(counts = c("cyl", "gear")),
    " Plain list " = list(where = "am = 1")
  ))
  v <- w$x$views
  expect_length(v, 3)
  expect_identical(v[[1]], list(
    name = "Fuel-efficient", columns = list("mpg", "cyl", "hp"), where = "mpg > 25",
    sort = list(list(name = "mpg", dir = "desc"))
  ))
  expect_identical(v[[2]], list(name = "By cylinders", counts = list("cyl", "gear")))
  expect_identical(v[[3]], list(name = "Plain list", where = "am = 1"))
  json <- htmlwidgets:::toJSON(w$x)
  expect_match(json, '"views":[{"name":"Fuel-efficient","columns":["mpg","cyl","hp"]', fixed = TRUE)
})

test_that("bad views fail with a clear message", {
  expect_error(plank(mtcars, views = plank_view()), "named list")
  expect_error(plank(mtcars, views = list(plank_view())), "needs a name")
  expect_error(plank(mtcars, views = list(a = plank_view(), a = plank_view())), "unique")
  expect_error(plank(mtcars, views = list(a = "x")), "plank_view")
  expect_error(plank(mtcars, views = list(a = plank_view(columns = "nope"))),
               "Unknown column in view 'a' `columns`: 'nope'")
  expect_error(plank(mtcars, views = list(a = plank_view(columns = "mpg", sort = "cyl"))),
               "view 'a' `sort` must be shown")
  expect_error(plank(mtcars, views = list(a = plank_view(counts = "zz"))), "view 'a' `counts`")
  # with no columns of its own, a view starts from the viewer's columns
  expect_silent(plank(mtcars, columns = c("carb", "mpg"), views = list(a = plank_view(sort = "carb"))))
})

test_that("a view can bring calculated columns", {
  w <- plank(mtcars, columns = c("mpg", "hp"), views = list(
    Power = plank_view(columns = c("mpg", "per ton"), calculated = c("per ton" = "hp / wt", big = "\"per ton\" > 50"),
                       sort = "-per ton", pin = "per ton", counts = "big", summary = c("per ton" = "median")),
    Short = plank_view(calculated = c(k = "hp / 1000"), sort = "k")
  ))
  v <- w$x$views
  expect_identical(v[[1]]$calculated, list(list(name = "per ton", text = "hp / wt"), list(name = "big", text = "\"per ton\" > 50")))
  expect_identical(v[[1]]$sort, list(list(name = "per ton", dir = "desc")))
  expect_identical(v[[1]]$counts, list("big"))
  expect_identical(v[[2]], list(name = "Short", calculated = list(list(name = "k", text = "hp / 1000")), sort = list(list(name = "k", dir = "asc"))))
  expect_match(htmlwidgets:::toJSON(w$x), '"calculated":[{"name":"k","text":"hp / 1000"}]', fixed = TRUE)
  expect_null(plank(mtcars, views = list(a = plank_view()))$x$views[[1]]$calculated)
  expect_identical(plank_view(calculated = list(k = "hp / 1000"))$calculated, list(k = "hp / 1000"))
  expect_output(print(plank_view(calculated = c(k = "hp / 1000"))), "calculated  k = hp / 1000")

  expect_error(plank_view(calculated = "hp / 1000"), "named vector of formulas")
  expect_error(plank_view(calculated = c(k = "")), "named vector of formulas")
  expect_error(plank_view(calculated = c(k = NA_character_)), "named vector of formulas")
  expect_error(plank_view(calculated = c(k = 1)), "named vector of formulas")
  expect_error(plank_view(calculated = c(k = "hp", K = "wt")), "names 'K' twice")
  expect_error(plank(mtcars, views = list(a = plank_view(calculated = c(HP = "wt")))), "view 'a' cannot be called 'HP'")
  # a column one view brings is not there for another
  expect_error(plank(mtcars, views = list(a = plank_view(calculated = c(k = "hp")), b = plank_view(columns = "k"))),
               "Unknown column in view 'b' `columns`: 'k'")
})

test_that("a view can open a cross-table", {
  cross <- function(x) plank(mtcars, views = list(a = plank_view(cross_table = x, calculated = c(k = "hp / wt"))))$x$views[[1]]$cross
  expect_identical(cross("cyl"), list(rows = "cyl"))
  expect_identical(cross(c("cyl", "gear")), list(rows = "cyl", cols = "gear"))
  expect_identical(
    cross(list(columns = "gear", rows = "cyl", show = "mean", value = "k", rows_by = "value", totals = FALSE, sort = "-total")),
    list(rows = "cyl", cols = "gear", bins = list("value", NA), show = "mean", value = "k", totals = FALSE, sort = "-total")
  )
  expect_identical(cross(list(rows = "cyl", columns = "gear", show = "column", totals = TRUE)), list(rows = "cyl", cols = "gear", show = "col"))
  w <- plank(mtcars, views = list(a = plank_view(cross_table = list(rows = "cyl", rows_by = "range"))))
  expect_match(htmlwidgets:::toJSON(w$x), '"cross":{"rows":"cyl","bins":["range",null]}', fixed = TRUE)
  expect_output(print(plank_view(cross_table = c("cyl", "gear"))), "cross_table rows = cyl, columns = gear")
  expect_null(plank_view()$cross_table)

  expect_error(plank_view(cross_table = c("a", "b", "c")), "one or two column names")
  expect_error(plank_view(cross_table = 1), "one or two column names, or a list")
  expect_error(plank_view(cross_table = list("a")), "or a list such as")
  expect_error(plank_view(cross_table = list(row = "a")), "Unknown setting in `cross_table`: 'row'")
  expect_error(plank_view(cross_table = list(columns = "a")), "needs `rows`")
  expect_error(plank_view(cross_table = list(rows = c("a", "b"))), "single string")
  expect_error(plank_view(cross_table = list(rows = "a", show = "average")), "must be one of \"count\"")
  expect_error(plank_view(cross_table = list(rows = "a", rows_by = "week")), "must be one of \"value\"")
  expect_error(plank_view(cross_table = list(rows = "a", show = "mean")), "needs `value`")
  expect_error(plank_view(cross_table = list(rows = "a", value = "b")), "needs `show`")
  expect_error(plank_view(cross_table = list(rows = "a", totals = "no")), "TRUE or FALSE")
  expect_error(cross("nope"), "Unknown column in view 'a' `cross_table$rows`: 'nope'", fixed = TRUE)
})

test_that("column names come from parquet files too", {
  path <- tempfile(fileext = ".parquet")
  on.exit(unlink(path))
  nanoparquet::write_parquet(mtcars[1:3], path)
  w <- plank(path, sort = "-disp", counts = "cyl")
  expect_identical(w$x$sort, list(list(name = "disp", dir = "desc")))
  expect_error(plank(path, counts = "hp"), "Unknown column")
})

test_that("pinned columns reach the browser and are checked", {
  w <- plank(mtcars, pin = c("mpg", "cyl"))
  expect_identical(w$x$pin, list("mpg", "cyl"))
  expect_null(plank(mtcars)$x$pin)
  expect_error(plank(mtcars, pin = "nope"), "Unknown column in `pin`")
  expect_error(plank(mtcars, pin = "carb"), "`pin` must be shown")
  v <- plank(mtcars, views = list(a = plank_view(columns = c("hp", "wt"), pin = "wt")))$x$views
  expect_identical(v[[1]]$pinned, list("wt"))
  expect_error(plank(mtcars, views = list(a = plank_view(columns = "hp", pin = "wt"))), "view 'a' `pin` must be shown")
  expect_output(print(plank_view(pin = "x")), "pin         x")
})

test_that("number formats reach the browser and are checked", {
  w <- plank(mtcars, formats = list(disp = list(decimals = 1, big_mark = TRUE), hp = list(big_mark = TRUE)))
  expect_identical(w$x$formats, list(disp = list(decimals = 1L, big_mark = TRUE), hp = list(big_mark = TRUE)))
  expect_null(plank(mtcars)$x$formats)
  expect_error(plank(mtcars, formats = list(list(decimals = 1))), "named list")
  expect_error(plank(mtcars, formats = list(zz = list(decimals = 1))), "Unknown column in `formats`")
  expect_error(plank(mtcars, formats = list(hp = list(decimals = 1.5))), "whole number")
  expect_error(plank(mtcars, formats = list(hp = list(big_mark = ","))), "TRUE or FALSE")
  expect_error(plank(mtcars, formats = list(hp = list(digits = 2))), "Unknown setting")
})

test_that("the add-in reads a selected object or parquet path", {
  path <- tempfile(fileext = ".parquet")
  on.exit(unlink(path))
  nanoparquet::write_parquet(mtcars, path)
  expect_identical(addin_data(path), path)
  expect_identical(addin_data(paste0('"', path, '"')), path)
  e <- new.env()
  e$df <- iris
  expect_identical(addin_data("df", e), iris)
  expect_identical(addin_data("head(df, 3)", e), head(iris, 3))
  expect_true(file.exists(system.file("rstudio", "addins.dcf", package = "plank")))
})

test_that("the summary row reaches the browser and is checked", {
  json <- function(w) htmlwidgets:::toJSON(w$x)
  expect_null(plank(mtcars)$x$summary)
  expect_true(plank(mtcars, summary = TRUE)$x$summary)
  expect_match(json(plank(mtcars, summary = TRUE)), '"summary":true', fixed = TRUE)
  w <- plank(mtcars, summary = c(mpg = "median", cyl = "distinct"))
  expect_identical(w$x$summary, list(mpg = "median", cyl = "distinct"))
  expect_match(json(w), '"summary":{"mpg":"median","cyl":"distinct"}', fixed = TRUE)
  expect_identical(plank(mtcars, summary = list(mpg = "median"))$x$summary, list(mpg = "median"))
  expect_true(plank(NULL, summary = TRUE)$x$summary)

  expect_error(plank(mtcars, summary = "median"), "named vector")
  expect_error(plank(mtcars, summary = NA), "named vector")
  expect_error(plank(mtcars, summary = c(mpg = "average")), "Unknown figure in `summary`: 'average'")
  expect_error(plank(mtcars, summary = c(zz = "mean")), "Unknown column in `summary`: 'zz'")
  expect_error(plank(mtcars, summary = c(mpg = "mean", mpg = "sum")), "names 'mpg' twice")

  v <- plank(mtcars, views = list(
    a = plank_view(summary = TRUE),
    b = plank_view(summary = c(mpg = "max")),
    c = plank_view(summary = FALSE)
  ))$x$views
  expect_identical(v[[1]], list(name = "a", summary = TRUE))
  expect_identical(v[[2]], list(name = "b", summary = list(mpg = "max")))
  expect_identical(v[[3]], list(name = "c"))
  expect_error(plank(mtcars, views = list(a = plank_view(summary = c(zz = "max")))), "view 'a' `summary`")
  expect_output(print(plank_view(summary = c(mpg = "max"))), "summary     mpg = max")
  expect_output(print(plank_view(summary = TRUE)), "the usual figures")
  expect_output(print(plank_view(summary = FALSE)), "starting columns")
})
