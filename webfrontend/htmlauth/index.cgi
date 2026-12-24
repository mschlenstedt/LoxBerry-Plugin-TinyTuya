#!/usr/bin/perl

# Copyright 2023 Michael Schlenstedt, michael@loxberry.de
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
# 
#     http://www.apache.org/licenses/LICENSE-2.0
# 
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.


##########################################################################
# Modules
##########################################################################

# use Config::Simple '-strict';
# use CGI::Carp qw(fatalsToBrowser);
use CGI;
use LoxBerry::System;
#use LoxBerry::IO;
use LoxBerry::JSON;
use LoxBerry::Log;
use warnings;
use strict;
#use Data::Dumper;

##########################################################################
# Variables
##########################################################################

my $log;

# Read Form
my $cgi = CGI->new;
my $q = $cgi->Vars;

my $version = LoxBerry::System::pluginversion();
my $template;

# Language Phrases
my %L;

# Globals 
my $CFGFILE = $lbpconfigdir . "/mqtt.json";
my $TTCFGFILE = $lbpconfigdir . "/tinytuya.json";
my %pids;
my %versions;

##########################################################################
# AJAX
##########################################################################

if( $q->{ajax} ) {

	## Logging for ajax requests
	$log = LoxBerry::Log->new (
		name => 'AJAX',
		filename => "$lbplogdir/ajax.log",
		loglevel => 7,
		addtime => 1,
		append => 1,
		nosession => 1,
	);
	# IMPORTANT: LoxBerry::Log re-hydrates the stderr/stdout output flags from
	# the persisted log session (SQLite logs_attr, keyed by the log filename).
	# If this ajax.log session was ever created with stderr/stdout enabled, every
	# later request gets those flags back - and since Apache serves the CGI's
	# STDOUT as the HTTP response, the log lines then prepend to / corrupt the
	# JSON answers (and inject a bogus HTTP header), so the WebUI reports e.g.
	# "Could not check your SecurePIN". Force file-only logging for AJAX.
	$log->stderr(0);
	$log->stdout(0);
	
	LOGSTART "P$$ Ajax call: $q->{ajax}";
	LOGDEB "P$$ Request method: " . $ENV{REQUEST_METHOD};
	
	## Handle all ajax requests 
	my %response;
	ajax_header();

	# CheckSecPin (WebUI SecPin Question)
	if( $q->{ajax} eq "checksecpin" ) {
		LOGINF "P$$ checksecpin: CheckSecurePIN was called.";
		$response{error} = &checksecpin();
		print JSON->new->canonical(1)->encode(\%response);
		exit();
	}

	# GetPIDs
	if( $q->{ajax} eq "getpids" ) {
		LOGINF "P$$ getpids: getpids was called.";
		pids();
		$response{pids} = \%pids;
		print JSON->new->canonical(1)->encode(\%response);
		exit();
	}

	# List of devices, without keys and credentials
	if( $q->{ajax} eq "getdevices" ) {
		LOGINF "P$$ getdevices: getdevices was called.";
		print JSON->new->canonical(1)->ascii(1)->encode(&getdevices());
		exit();
	}

	# Current values of the devices
	if( $q->{ajax} eq "getstatus" ) {
		LOGINF "P$$ getstatus: getstatus was called.";
		print JSON->new->canonical(1)->ascii(1)->encode(&getstatus($q->{id}));
		exit();
	}

	# Set a value of a device
	if( $q->{ajax} eq "setdevice" ) {
		LOGINF "P$$ setdevice: setdevice was called.";
		$response{error} = &setdevice($q->{id}, $q->{dp}, $q->{value});
		print JSON->new->canonical(1)->ascii(1)->encode(\%response);
		exit();
	}

	# All other requests need to send the SecPIN
	if($ENV{REQUEST_METHOD}) {
		LOGINF "P$$ Remote request - checking SecurePIN";
		my $seccheck = LoxBerry::System::check_securepin($q->{secpin});
		if($seccheck) {
			LOGERR "P$$ SecurePIN error: $seccheck";
			$response{error} = $seccheck;
			$response{secpinerror} = 1;
			$response{message} = "SecurePIN invalid";
			print JSON->new->canonical(1)->encode(\%response);
			exit(1);
		} else {
			LOGINF "P$$ SecurePIN ok";
		}
	}
	
	# Save MQTT Settings
	if( $q->{ajax} eq "savemqtt" ) {
		LOGINF "P$$ savemqtt: savemqtt was called.";
		$response{error} = &savemqtt();
		print JSON->new->canonical(1)->encode(\%response);
	}
	
	# Save TinyTuya Settings
	if( $q->{ajax} eq "savetinytuya" ) {
		LOGINF "P$$ savetinytuya: savetinytuya was called.";
		my $start = time;
		$response{error} = &savetinytuya();
		# The wizard writes the list of devices only if the cloud has answered
		my $devices = &read_json("$lbpconfigdir/devices.json");
		$response{devices} = ref($devices) eq "ARRAY" ? scalar(@$devices) : 0;
		$response{cloud} = $response{devices} && (stat("$lbpconfigdir/devices.json"))[9] >= $start ? 1 : 0;
		print JSON->new->canonical(1)->encode(\%response);
	}

	# Get config
	if( $q->{ajax} eq "getconfig" ) {
		LOGINF "P$$ getconfig: Getconfig was called.";
		my $content;
		if ( !$q->{config} ) {
			LOGINF "P$$ getconfig: No config given.";
			$response{error} = "1";
			$response{message} = "No config given";
		}
		elsif ( &checksecpin() ) {
			LOGINF "P$$ getconfig: Wrong SecurePIN.";
			$response{error} = "1";
			$response{message} = "Wrong SecurePIN";
		}
		elsif ( !-e $lbpconfigdir . "/" . $q->{config} . ".json" ) {
			LOGINF "P$$ getconfig: Config file does not exist.";
			$response{error} = "1";
			$response{message} = "Config file does not exist";
		}
		else {
			# Config
			my $cfgfile = $lbpconfigdir . "/" . $q->{config} . ".json";
			LOGINF "P$$ Parsing Config: " . $cfgfile;
			$content = LoxBerry::System::read_file("$cfgfile");
			print $content;
		}
		print JSON->new->canonical(1)->encode(\%response) if !$content;
	}

	# Restart services
	if( $q->{ajax} eq "restartbridge" ) {
		$response{error} = &restartbridge();
		print JSON->new->canonical(1)->encode(\%response);
	}

	# Stop services
	if( $q->{ajax} eq "stopbridge" ) {
		$response{error} = &stopbridge();
		print JSON->new->canonical(1)->encode(\%response);
	}

	# Get installed and available TinyTuya module versions
	if( $q->{ajax} eq "getversions" ) {
		LOGINF "P$$ getversions: getversions was called.";
		my (undef, $current) = LoxBerry::System::execute("$lbpbindir/upgrade.sh current 2>/dev/null");
		my (undef, $available) = LoxBerry::System::execute("$lbpbindir/upgrade.sh available 2>/dev/null");
		$current = LoxBerry::System::trim($current // "");
		$available = LoxBerry::System::trim($available // "");
		my $update_available = 0;
		if( $current ne "" && $available ne "" ) {
			eval {
				require version;
				$update_available = 1 if( version->parse("v" . $current) < version->parse("v" . $available) );
			};
			if( $@ ) {
				LOGERR "P$$ getversions: Could not compare versions: $@";
			}
		}
		LOGINF "P$$ getversions: current=$current available=$available update_available=$update_available";
		$response{versions} = {
			current => $current,
			available => $available,
			update_available => $update_available,
		};
		print JSON->new->canonical(1)->encode(\%response);
	}

	# Upgrade TinyTuya python module
	if( $q->{ajax} eq "upgradetinytuya" ) {
		LOGINF "P$$ upgradetinytuya: upgradetinytuya was called.";
		my ($exitcode, $output) = LoxBerry::System::execute("sudo $lbpbindir/upgrade.sh </dev/null 2>&1");
		if( !defined $exitcode || $exitcode != 0 ) {
			LOGERR "P$$ upgradetinytuya: upgrade.sh failed with exitcode " . ($exitcode // "undef");
			$response{error} = 1;
			$response{message} = "Upgrade failed";
		} else {
			LOGINF "P$$ upgradetinytuya: upgrade finished successfully.";
			$response{error} = 0;
		}
		print JSON->new->canonical(1)->encode(\%response);
	}

	exit;

##########################################################################
# Normal request (not AJAX)
##########################################################################

} else {

	# Prevent reading configs from others
	system("chmod 0600 $lbpconfigdir/*.json");

	require LoxBerry::Web;
	
	## Logging for serverside webif requests
	#$log = LoxBerry::Log->new (
	#	name => 'Webinterface',
	#	filename => "$lbplogdir/webinterface.log",
	#	stderr => 1,
	#	loglevel => 7,
	#	addtime => 1
	#);
	#LOGSTART "TinyTuya WebIf";
	
	# Default is the list of devices. MQTT and Update are part of the settings.
	my %templates = ( devices => "devices.html", tinytuya => "settings.html", mqtt => "settings.html", update => "settings.html", log => "log.html" );
	$q->{form} = "devices" if ( !$q->{form} || !$templates{$q->{form}} );

	# Init Template
	$template = HTML::Template->new(
	    filename => "$lbptemplatedir/$templates{$q->{form}}",
	    global_vars => 1,
	    loop_context_vars => 1,
	    die_on_bad_params => 0,
	);
	%L = LoxBerry::System::readlanguage($template, "language.ini");
	$template->param("LOGLIST", LoxBerry::Web::loglist_html()) if ( $q->{form} eq "log" );

	# Print the form
	&form_print();
}

exit;


##########################################################################
# Print Form
##########################################################################

sub form_print
{

	# Navbar
	our %navbar;

	$navbar{10}{Name} = "$L{'COMMON.LABEL_DEVICES'}";
	$navbar{10}{URL} = 'index.cgi?form=devices';
	$navbar{10}{active} = 1 if $q->{form} eq "devices";
	
	$navbar{30}{Name} = "$L{'COMMON.LABEL_SETTINGS'}";
	$navbar{30}{URL} = 'index.cgi?form=tinytuya';
	$navbar{30}{active} = 1 if $q->{form} =~ /^(tinytuya|mqtt|update)$/;

	$navbar{40}{Name} = "$L{'COMMON.LABEL_TINYTUYAWEBUI'}";
	$navbar{40}{URL} = "http://$ENV{SERVER_NAME}:" . &serverport();
	$navbar{40}{target} = "_blank";

	$navbar{99}{Name} = "$L{'COMMON.LABEL_LOG'}";
	$navbar{99}{URL} = 'index.cgi?form=log';
	$navbar{99}{active} = 1 if $q->{form} eq "log";
	
	# Template
	LoxBerry::Web::lbheader($L{'COMMON.LABEL_PLUGINTITLE'} . " V$version", "https://wiki.loxberry.de/plugins/tinytuya/start", "");
	print '<link rel="stylesheet" href="tinytuya.css?v=' . (stat("$lbphtmlauthdir/tinytuya.css"))[9] . '">' . "\n";
	print $template->output();
	print &phrases();
	print '<script src="tinytuya.js?v=' . (stat("$lbphtmlauthdir/tinytuya.js"))[9] . '"></script>' . "\n";
	LoxBerry::Web::lbfooter();
	
	exit;

}


# Phrases for the script are those of the sections JS and DP
sub phrases
{
	my $html = '<div id="tt-phrases" hidden>';
	foreach my $key ( sort grep { /^(JS|DP)\./ } keys %L ) {
		my $text = $L{$key};
		$text =~ s/&/&amp;/g;
		$text =~ s/</&lt;/g;
		$text =~ s/>/&gt;/g;
		$html .= "<span data-key=\"$key\">$text</span>";
	}
	return ("$html</div>\n");
}


######################################################################
# AJAX functions
######################################################################

sub ajax_header
{
	print $cgi->header(
			-type => 'application/json',
			-charset => 'utf-8',
			-status => '200 OK',
	);	
}	

sub checksecpin
{
	# 1 = wrong, 2 = file cannot be opened, 3 = locked
	my $error = LoxBerry::System::check_securepin($q->{secpin});
	if ( $error ) {
		LOGINF "P$$ checksecpin: The entered securepin is wrong.";
	} else {
		LOGINF "P$$ checksecpin: You have entered the correct securepin. Continuing.";
		$error = 0;
	}
	return ($error);
}

sub read_json
{
	my ($file) = @_;
	my $content = -e $file ? LoxBerry::System::read_file($file) : "";
	my $data = eval { JSON->new->utf8->decode($content) };
	return ($data);
}

sub serverport
{
	my $cfg = &read_json($TTCFGFILE);
	my $port = ref($cfg) eq "HASH" ? $cfg->{'serverPort'} : "";
	return ( ($port // "") =~ /^(\d+)$/ ? $1 : 8888 );
}

# Ask the TinyTuya server for several paths at the same time, as devices may
# take seconds to answer. Returns the decoded answers, without those that failed.
sub ask_server
{
	require IO::Socket::INET;
	require IO::Select;
	my ($timeout, @paths) = @_;
	my $port = &serverport();
	my $end = time + $timeout;
	my $select = IO::Select->new();
	my (%answers, %open);

	while ( (@paths || %open) && time < $end ) {
		while ( @paths && keys %open < 10 ) {
			my $path = shift (@paths);
			my $socket = IO::Socket::INET->new( PeerAddr => "127.0.0.1", PeerPort => $port, Timeout => 3 );
			# Server is not running
			return (\%answers) if ( !$socket );
			print $socket "GET $path HTTP/1.0\r\n\r\n";
			$socket->flush();
			$select->add($socket);
			$open{$socket} = { path => $path, data => "" };
		}
		foreach my $socket ( $select->can_read(1) ) {
			my $request = $open{$socket};
			next if ( sysread($socket, $request->{data}, 65536, length($request->{data})) );
			$select->remove($socket);
			delete $open{$socket};
			close ($socket);
			my (undef, $body) = split (/\r?\n\r?\n/, $request->{data}, 2);
			my $answer = eval { JSON->new->utf8->decode($body // "") };
			$answers{$request->{path}} = $answer if ( defined $answer );
		}
	}
	return (\%answers);
}

# Everything the web page shows of the devices. The keys stay here.
sub getdevices
{
	my %response = ( devices => [] );
	my $answers = &ask_server(5, "/devices");
	my $found = $answers->{"/devices"};
	my $registered = &read_json("$lbpconfigdir/devices.json");
	my $cfg = &read_json($TTCFGFILE);
	my $mqtt = &read_json($CFGFILE);
	my %devices;

	&pids();
	$response{bridge} = $pids{'bridge'} && $pids{'server'} ? 1 : 0;
	$response{server} = ref($found) eq "HASH" ? 1 : 0;
	$response{stopped} = -e "$lbpconfigdir/bridge_stopped.cfg" ? 1 : 0;
	$response{configured} = ref($cfg) eq "HASH" && $cfg->{'apiKey'} && $cfg->{'apiSecret'} ? 1 : 0;
	$response{topic} = ref($mqtt) eq "HASH" && $mqtt->{'topic'} ? $mqtt->{'topic'} : "tinytuya";
	require LoxBerry::IO;
	my $mqttcred = LoxBerry::IO::mqtt_connectiondetails();
	$response{udpport} = $mqttcred->{'udpinport'} if ( $mqttcred );
	$response{ip} = LoxBerry::System::get_localip();

	# Devices of the Tuya account
	foreach my $device ( ref($registered) eq "ARRAY" ? @$registered : () ) {
		next if ( ref($device) ne "HASH" || !$device->{'id'} );
		$devices{$device->{'id'}} = {
			id => $device->{'id'},
			name => $device->{'name'} // "",
			product => $device->{'product_name'} // "",
			category => $device->{'category'} // "",
			mapping => ref($device->{'mapping'}) eq "HASH" ? $device->{'mapping'} : {},
			key => $device->{'key'} ? 1 : 0,
			online => 0,
		};
	}
	# Devices in the network
	foreach my $id ( ref($found) eq "HASH" ? keys %$found : () ) {
		my $device = $found->{$id};
		next if ( ref($device) ne "HASH" );
		$devices{$id} = { id => $id, product => "", category => "", mapping => {} } if ( !$devices{$id} );
		$devices{$id}{name} ||= $device->{'name'} // "";
		$devices{$id}{ip} = $device->{'ip'} // "";
		$devices{$id}{version} = $device->{'version'} // "";
		$devices{$id}{key} = $device->{'key'} ? 1 : 0;
		$devices{$id}{online} = 1;
	}
	@{$response{devices}} = map { $devices{$_} } sort keys %devices;
	return (\%response);
}

# Current values of one device or of all devices with a key
sub getstatus
{
	my ($id) = @_;
	my %response = ( status => {} );
	my @ids = ( $id // "" );
	if ( !$id ) {
		my $found = &ask_server(5, "/devices")->{"/devices"};
		@ids = ref($found) eq "HASH" ? grep { ref($found->{$_}) eq "HASH" && $found->{$_}{'key'} } sort keys %$found : ();
	}
	@ids = grep { /^[\w-]+$/ } @ids;
	my $answers = &ask_server(20, map { "/status/$_" } @ids);
	foreach my $id ( @ids ) {
		my $answer = $answers->{"/status/$id"};
		if ( ref($answer) eq "HASH" && ref($answer->{'dps'}) eq "HASH" ) {
			$response{status}{$id} = { dps => $answer->{'dps'} };
		} else {
			$response{status}{$id} = { error => ref($answer) eq "HASH" && $answer->{'Err'} ? "$answer->{'Err'}" : "1" };
		}
	}
	return (\%response);
}

# The value is written like in the URL of the TinyTuya server: true, 25 or "text"
sub setdevice
{
	require URI::Escape;
	my ($id, $dp, $value) = @_;
	if ( ($id // "") !~ /^[\w-]+$/ || ($dp // "") !~ /^\w+$/ || ($value // "") eq "" ) {
		LOGERR "P$$ setdevice: Invalid parameters.";
		return (1);
	}
	my $path = "/set/$id/$dp/" . URI::Escape::uri_escape($value);
	my $answer = &ask_server(15, $path)->{$path};
	if ( ref($answer) ne "HASH" || $answer->{'Error'} ) {
		LOGERR "P$$ setdevice: " . ( ref($answer) eq "HASH" ? $answer->{'Error'} : "No answer from the TinyTuya server" );
		return (1);
	}
	return (0);
}

sub savemqtt
{
	my $errors;
	my $jsonobj = LoxBerry::JSON->new();
	my $cfg = $jsonobj->open(filename => $CFGFILE);
	my $i = 0;
	$q->{'topic'} = "tinytuya" if ( $q->{'topic'} eq "" ) ;
	$q->{'pollingtime'} = 5 if ( $q->{'pollingtime'} eq "" ) ;
	$cfg->{'topic'} = $q->{'topic'};
	$cfg->{'pollingtime'} = $q->{'pollingtime'};
	$jsonobj->write();
	
	# Save mqtt_subscriptions.cfg for MQTT Gateway
	my $subscr_file = $lbpconfigdir."/mqtt_subscriptions.cfg";
	eval {
		open(my $fh, '>', $subscr_file);
		print $fh $q->{'topic'} . "/#\n";
		close $fh;
	};
	if ($@) {
		LOGERR "savemqtt: Could not write $subscr_file: $@";
	}

	return ($errors);
}

sub savetinytuya
{
	my $errors;
	# TuyaConfig
	my $jsonobj = LoxBerry::JSON->new();
	my $cfg = $jsonobj->open(filename => $TTCFGFILE);
	$cfg->{'apiKey'} = $q->{'apiKey'};
	$cfg->{'apiSecret'} = $q->{'apiSecret'};
	$cfg->{'apiRegion'} = $q->{'apiRegion'};
	$cfg->{'apiDeviceID'} = $q->{'apiDeviceID'};
	$cfg->{'serverPort'} = $q->{'serverPort'};
	$jsonobj->write();
	eval {
		system("$lbpbindir/wizard.sh >/dev/null 2>&1");
	};

	return ($errors);
}

sub pids
{
	$pids{'bridge'} = trim(`pgrep -f $lbpdatadir/server/mqtt/mqtt_gateway.py`) ;
	$pids{'server'} = trim(`pgrep -f $lbpdatadir/server/server.py`) ;
	return();
}

sub restartbridge
{

	# Restart services from WebUI
	my $errors;
	eval {
		system("$lbpbindir/watchdog.pl --action=restart >/dev/null 2>&1");
	};
	if ($@) {
		$errors++;
	}

	return ($errors);

}

sub stopbridge
{

	# Restart services from WebUI
	my $errors;
	eval {
		system("$lbpbindir/watchdog.pl --action=stop >/dev/null 2>&1");
	};
	if ($@) {
		$errors++;
	}

	return ($errors);

}

END {
	if($log) {
		LOGEND;
	}
}

