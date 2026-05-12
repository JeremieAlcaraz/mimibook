fn main() {
    println!(
        "book-sprout autonomous writing agent — day {}",
        option_env!("DAY_COUNT").unwrap_or("0")
    );
}

#[cfg(test)]
mod tests {
    #[test]
    fn template_builds() {
        assert_eq!(2 + 2, 4);
    }
}
