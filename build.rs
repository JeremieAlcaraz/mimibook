fn main() {
    if std::env::var("DAY_COUNT").is_err() {
        if let Ok(content) = std::fs::read_to_string("agent/state/day-count") {
            if let Ok(day) = content.trim().parse::<u32>() {
                println!("cargo:rustc-env=DAY_COUNT={day}");
            }
        }
    }
    println!("cargo:rerun-if-changed=agent/state/day-count");
}
