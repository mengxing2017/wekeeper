//! Read-only message analytics. Never grants or invokes a delivery.
pub mod domain;
pub(crate) mod execution;
pub mod north;
pub mod south;
#[cfg(test)]
mod test_support;
