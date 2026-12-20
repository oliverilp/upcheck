/**
 * Up to 5 attempts per AWS call ride out short throttling of the table's provisioned capacity
 * (the Go backend uses the same).
 */
export const AWS_MAX_ATTEMPTS = 5
