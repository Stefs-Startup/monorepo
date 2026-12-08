package com.cmp.geotimer.domain

import org.junit.Assert.assertTrue
import org.junit.Test

class LocationTimerValidatorTest {

    @Test
    fun `valid location timer passes validation`() {
        val result = LocationTimerValidator.validateFields(
            title = "Laundry check",
            placeName = "Home",
            latitude = 37.4220,
            longitude = -122.0841,
            radiusMeters = 150f,
            durationSeconds = 900L
        )
        assertTrue(result is ValidationResult.Valid)
    }

    @Test
    fun `blank place name or out-of-bounds coordinates fail validation`() {
        val result = LocationTimerValidator.validateFields(
            title = "Test",
            placeName = " ",
            latitude = 95.0,
            longitude = -200.0,
            radiusMeters = 20f,
            durationSeconds = 30L
        )
        assertTrue(result is ValidationResult.Invalid)
        val errors = (result as ValidationResult.Invalid).errors
        assertTrue(errors.size >= 5)
    }
}
