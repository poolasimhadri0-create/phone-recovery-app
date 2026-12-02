package com.umrn.phonerecovery

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.PhoneAndroid
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.lifecycle.viewmodel.compose.viewModel
import com.umrn.phonerecovery.ui.screens.*
import com.umrn.phonerecovery.ui.theme.UmrnTheme
import com.umrn.phonerecovery.ui.viewmodel.UmrnViewModel

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            UmrnTheme {
                val vm: UmrnViewModel = viewModel()
                val state by vm.uiState.collectAsState()
                var currentTab by remember { mutableStateOf("home") }
                var showWelcome by remember { mutableStateOf(!state.isAuthenticated) }
                var showEnroll by remember { mutableStateOf(false) }

                if (!state.isAuthenticated && showWelcome) {
                    WelcomeScreen(
                        onContinueToLogin = { showWelcome = false }
                    )
                } else if (!state.isAuthenticated) {
                    AuthScreen(
                        state = state,
                        onRequestOtp = { phone, email, channel, activity ->
                            vm.requestOtp(phone, email, channel, activity) {
                                showEnroll = vm.uiState.value.enrolledDeviceId == null
                            }
                        },
                        onVerifyOtp = { otp ->
                            vm.verifyOtp(otp) {
                                showEnroll = vm.uiState.value.enrolledDeviceId == null
                            }
                        },
                        onResetOtp = vm::resetOtpFlow,
                        onRecoverWithCode = { phone, code ->
                            vm.recoverWithCode(phone, code) { currentTab = "recover" }
                        },
                        onBackToWelcome = { showWelcome = true }
                    )
                } else if (showEnroll) {
                    EnrollScreen(
                        state = state,
                        onEnroll = { name, loc, notif, bg ->
                            vm.enrollCurrentPhone(name, loc, notif, bg) {
                                showEnroll = false
                                currentTab = "home"
                            }
                        }
                    )
                } else {
                    Scaffold(
                        bottomBar = {
                            NavigationBar {
                                NavigationBarItem(
                                    selected = currentTab == "home",
                                    onClick = { currentTab = "home" },
                                    icon = { Icon(Icons.Default.Home, contentDescription = "Home") },
                                    label = { Text("Home") }
                                )
                                NavigationBarItem(
                                    selected = currentTab == "devices",
                                    onClick = { currentTab = "devices" },
                                    icon = { Icon(Icons.Default.PhoneAndroid, contentDescription = "Devices") },
                                    label = { Text("Devices") }
                                )
                                NavigationBarItem(
                                    selected = currentTab == "recover",
                                    onClick = { currentTab = "recover" },
                                    icon = { Icon(Icons.Default.LocationOn, contentDescription = "Recover") },
                                    label = { Text("Recover") }
                                )
                                NavigationBarItem(
                                    selected = currentTab == "assistant",
                                    onClick = { currentTab = "assistant" },
                                    icon = { Icon(Icons.Default.Build, contentDescription = "AI") },
                                    label = { Text("AI") }
                                )
                                NavigationBarItem(
                                    selected = currentTab == "profile",
                                    onClick = { currentTab = "profile" },
                                    icon = { Icon(Icons.Default.Person, contentDescription = "Profile") },
                                    label = { Text("Profile") }
                                )
                            }
                        }
                    ) { innerPadding ->
                        Surface(modifier = Modifier.padding(innerPadding)) {
                            when (currentTab) {
                                "home" -> HomeTab(
                                    state = state,
                                    onLocateClick = { currentTab = "recover" },
                                    onEnrollClick = { showEnroll = true },
                                    onGenerateCodes = vm::generateRecoveryCodes,
                                    onRefresh = vm::refreshDashboard
                                )
                                "devices" -> DevicesTab(
                                    state = state,
                                    onSelectForRecover = { dev ->
                                        vm.selectDevice(dev)
                                        currentTab = "recover"
                                    },
                                    onEnrollClick = { showEnroll = true }
                                )
                                "recover" -> RecoverTab(
                                    state = state,
                                    onSelectDevice = vm::selectDevice,
                                    onLocateNow = vm::locateSelectedDevice,
                                    onToggleLostMode = vm::toggleLostMode
                                )
                                "assistant" -> AssistantTab(state = state, onSend = vm::sendAiMessage)
                                "profile" -> ProfileTab(
                                    state = state,
                                    onGenerateCodes = vm::generateRecoveryCodes,
                                    onLogout = vm::logout
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
