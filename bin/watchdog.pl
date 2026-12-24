#!/usr/bin/perl

use LoxBerry::System;
use LoxBerry::IO;
use LoxBerry::Log;
use LoxBerry::JSON;
use Getopt::Long;
use HTTP::Tiny;
#use warnings;
use strict;
#use Data::Dumper;

# Version of this script
my $version = "1.0.1";

# Globals
my $error;
my $verbose;
my $action;

# Logging
# Create a logging object
my $log = LoxBerry::Log->new (  name => "watchdog",
package => 'tinytuya',
logdir => "$lbplogdir",
addtime => 1,
);
$log->default;

# Commandline options
# CGI doesn't work from other CGI skripts... :-(
GetOptions ('verbose=s' => \$verbose,
            'action=s' => \$action);

# Verbose
if ($verbose) {
        $log->stdout(1);
        $log->loglevel(7);
}

LOGSTART "Starting Watchdog";

# Lock
my $status = LoxBerry::System::lock(lockfile => 'tinytuya-watchdog', wait => 900);
if ($status) {
    print "$status currently running - Quitting.";
    exit (1);
}

# Read Configuration

# Todo
if ( $action eq "start" ) {

	&start();

}

elsif ( $action eq "stop" ) {

	&stop();

}

elsif ( $action eq "restart" ) {

	&restart();

}

elsif ( $action eq "check" ) {

	&check();

}

else {

	LOGERR "No valid action specified. --action=start|stop|restart|check is required. Exiting.";
	print "No valid action specified. --action=start|stop|restart|check is required. Exiting.\n";
	exit(1);

}

#LOGEND "This is the end - My only friend, the end...";
#LoxBerry::System::unlock(lockfile => 'landroid-ng-watchdog');

exit;


#############################################################################
# Sub routines
#############################################################################

##
## Start
##
sub start
{

	if (-e  "$lbpconfigdir/bridge_stopped.cfg") {
		unlink("$lbpconfigdir/bridge_stopped.cfg");
	}

	LOGINF "START called...";
	LOGINF "Starting Bridge...";

	# Create mqtt.json for mqtt_gateway of TinyTuya
	my $cfgfile = $lbpconfigdir . "/mqtt.json";
	my $jsonobj = LoxBerry::JSON->new();
	my $cfg = $jsonobj->open(filename => $cfgfile);
	my $mqttcred = LoxBerry::IO::mqtt_connectiondetails();
	$cfg->{broker} = $mqttcred->{brokerhost};
	$cfg->{port} = $mqttcred->{brokerport};
	$cfg->{username} = $mqttcred->{brokeruser};
	$cfg->{password} = $mqttcred->{brokerpass};
	$jsonobj->write();
	execute( "chmod 0600 $lbpconfigdir/mqtt.json" );

	# Configure Server Port
	my $port = serverport();
	system ("sed -i 's/^APIPORT =.*\$/APIPORT = " . $port . "/g' $lbpdatadir/server/server.py > /dev/null 2>&1");
	system ("sed -i 's/^APIPORT =.*\$/APIPORT = " . $port . "/g' $lbpdatadir/server/mqtt/mqtt_gateway.py > /dev/null 2>&1");
	#system ("sed -i 's#:[[:digit:]]\\+/#:" . $cfgtt->{serverPort} . "/#g' $lbpdatadir/server/web/*.html > /dev/null 2>&1");

	# Logging for Bridge
	# Create a logging object
	my $logtwo = LoxBerry::Log->new (  name => "bridge",
	package => 'tinytuya',
	logdir => "$lbplogdir",
	addtime => 1,
	);
	my $logthree = LoxBerry::Log->new (  name => "Webserver",
	package => 'tinytuya',
	logdir => "$lbplogdir",
	addtime => 1,
	);
	# Loglevel
	my $loglevel = "";
	$loglevel = "-d" if ($log->loglevel() eq 6 || $log->loglevel() eq 7);
	# Create Log
	$logtwo->LOGSTART("Bridge started.");
	$logtwo->INF("Bridge will be started.");
	my $bridgelogfile = $logtwo->filename();
	$logthree->LOGSTART("Webserver started.");
	$logthree->INF("Webserver will be started.");
	my $webserverlogfile = $logthree->filename();
	killprocesses();
	system ("cd $lbpdatadir/server && python3 $lbpdatadir/server/server.py $loglevel >> $webserverlogfile 2>&1 &");

	# The gateway sets the topic "running" to 1 as soon as it is connected to the
	# broker, even if the webserver is dead. So only start it if the webserver
	# answers. Otherwise "running" stays at 0 (last will of the stopped gateway).
	if (!waitforserver(30)) {
		LOGERR "Webserver does not answer on port $port. Bridge will not be started. Check the Webserver logfile.";
		return(1);
	}

	system ("cd $lbpdatadir/server/mqtt && python3 $lbpdatadir/server/mqtt/mqtt_gateway.py $loglevel >> $bridgelogfile 2>&1 &");

	LOGOK "Done.";

	return(0);

}

sub stop
{

	LOGINF "STOP called...";
	LOGINF "Stopping Bridge...";
	killprocesses();

	my $response = LoxBerry::System::write_file("$lbpconfigdir/bridge_stopped.cfg", "1");

	LOGOK "Done.";

	return(0);

}

sub restart
{

	LOGINF "RESTART called...";
	&stop();
	sleep (2);
	&start();

	return(0);

}

sub check
{

	LOGINF "CHECK called...";

	if (-e  "$lbpconfigdir/bridge_stopped.cfg") {
		LOGOK "Bridge was stopped manually. Nothing to do.";
		return(0);
	}
	
	# Creating tmp file with failed checks
	if (!-e "/dev/shm/tinytuya-watchdog-fails.dat") {
		my $response = LoxBerry::System::write_file("/dev/shm/tinytuya-watchdog-fails.dat", "0");
	}

	my ($exitcode, $output)  = execute ("pgrep -f $lbpdatadir/server/mqtt/mqtt_gateway.py");
	my ($exitcodeweb, $outputweb)  = execute ("pgrep -f $lbpdatadir/server/server.py");
	# The process of the webserver can be alive while its API does not answer anymore
	my $answers = $exitcodeweb == 0 && (serveranswers() || serveranswers());
	if ($exitcode != 0 || $exitcodeweb != 0 || !$answers) {
		LOGWARN "Bridge (exitcode $exitcode) and/or Webserver (exitcode $exitcodeweb) seems to be dead";
		LOGWARN "Webserver process is running, but does not answer." if ($exitcodeweb == 0 && !$answers);
		my $fails = LoxBerry::System::read_file("/dev/shm/tinytuya-watchdog-fails.dat");
		chomp ($fails);
		$fails++;
		my $response = LoxBerry::System::write_file("/dev/shm/tinytuya-watchdog-fails.dat", "$fails");
		if ($fails > 9) {
			LOGERR "Too many failures. Will stop watchdogging... Check your configuration and start bridge manually.";
		} else {
			&restart();
		}
	} else {
		LOGOK "Bridge seems to be alive. Nothing to do.";
		my $response = LoxBerry::System::write_file("/dev/shm/tinytuya-watchdog-fails.dat", "0");
	}

	return(0);

}

##
## Port of the Webserver
##
sub serverport
{

	my $jsonobj = LoxBerry::JSON->new();
	my $cfg = $jsonobj->open(filename => "$lbpconfigdir/tinytuya.json", readonly => 1);
	return ($cfg->{serverPort} || 8888);

}

##
## Check if the API of the Webserver answers
##
sub serveranswers
{

	my $http = HTTP::Tiny->new(timeout => 10, no_proxy => "127.0.0.1");
	my $response = $http->get("http://127.0.0.1:" . serverport() . "/numdevices");
	return ($response->{success});

}

##
## Wait until the API of the Webserver answers
##
sub waitforserver
{

	my ($seconds) = @_;
	my $end = time() + $seconds;
	while (time() < $end) {
		return (1) if serveranswers();
		sleep 1;
	}
	return (0);

}

##
## Stop Bridge and Webserver and wait until they are gone. Otherwise the port
## is still in use when the new Webserver starts.
##
sub killprocesses
{

	my @scripts = ("$lbpdatadir/server/mqtt/mqtt_gateway.py", "$lbpdatadir/server/server.py");
	system ("pkill -f $_") foreach (@scripts);
	foreach my $script (@scripts) {
		for (1..10) {
			last if (!`pgrep -f $script`);
			sleep 1;
		}
		if (`pgrep -f $script`) {
			LOGWARN "$script does not stop. Killing it.";
			system ("pkill -9 -f $script");
			sleep 1;
		}
	}

}

##
## Always execute when Script ends
##
END {

	LOGEND "This is the end - My only friend, the end...";
	LoxBerry::System::unlock(lockfile => 'tinytuya-watchdog');

}
